#include "engine.h"

#include <assert.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

int64_t monotonic_ns(void)
{
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return ts.tv_sec * INT64_C(1000000000) + ts.tv_nsec;
}

/* The segment tree supports range queries by topology as well as memory/model
   occupancy. A completion, allocation or failure changes one root-to-leaf path. */
static int lighter(const Engine *e, int a, int b)
{
    if (a < 0) return b;
    if (b < 0) return a;
    return e->cards[a].busy <= e->cards[b].busy ? a : b;
}

static void merge(Engine *e, int node)
{
    FreeSet *p = &e->free_tree[node];
    const FreeSet *left = &e->free_tree[2 * node], *right = left + 1;
    p->bins = left->bins | right->bins;
    for (int t = 0; t < TIERS; ++t)
        p->lightest[t] = lighter(e, left->lightest[t], right->lightest[t]);
}

static void leaf(Engine *e, int id)
{
    FreeSet *p = &e->free_tree[TREE_LEAVES + id];
    const Gpu *g = id < e->size ? &e->cards[id] : NULL;
    bool idle = g && !g->failed && !g->job;
    p->bins = idle ? 1u << (g->tier * MODELS + g->model) : 0;
    for (int t = 0; t < TIERS; ++t)
        p->lightest[t] = idle && g->tier >= t ? id : -1;
}

static void update(Engine *e, int id)
{
    leaf(e, id);
    for (int node = (TREE_LEAVES + id) / 2; node; node /= 2)
        merge(e, node);
}

static unsigned range_mask(const Engine *e, int first, int end)
{
    unsigned mask = 0;
    for (int l = TREE_LEAVES + first, r = TREE_LEAVES + end; l < r; l /= 2, r /= 2) {
        if (l & 1) mask |= e->free_tree[l++].bins;
        if (r & 1) mask |= e->free_tree[--r].bins;
    }
    return mask;
}

static int first_idle(const Engine *e, unsigned mask, int start)
{
    int node = TREE_LEAVES + start;
    while (!(e->free_tree[node].bins & mask)) {
        while (node & 1) node /= 2;
        if (!node) return -1;
        ++node;
    }
    while (node < TREE_LEAVES) {
        node *= 2;
        if (!(e->free_tree[node].bins & mask)) ++node;
    }
    return node - TREE_LEAVES;
}

/* These are disclosed simulation assumptions, not hardware specifications.
   Three memory classes (8/16/24 GiB), normalized speeds 1/1.35/1.9. */
static int compute_ms(const Job *job, int tier, int model)
{
    static const int speed[] = {100, 135, 190};
    int duration = (job->service_ms * 100 + speed[tier] - 1) / speed[tier];
    return duration + (model == job->model ? 0 : 320);
}

static int network_ms(const Job *job, int id)
{
    int src = job->origin_rack * GPUS_PER_RACK;
    int scale = 1 + job->bytes / 65536;
    if (src / GPUS_PER_RACK == id / GPUS_PER_RACK) return 0;
    if (src / GPUS_PER_CLUSTER == id / GPUS_PER_CLUSTER) return 4 * scale;
    if (src / GPUS_PER_REGION == id / GPUS_PER_REGION) return 15 * scale;
    return 45 * scale;
}

static int allocate_gpu(const Engine *e, const Job *job)
{
    unsigned fits = ~0u << (job->tier * MODELS);
    if (e->policy == ROUND_ROBIN) {
        int id = first_idle(e, fits, e->cursor);
        return id >= 0 ? id : first_idle(e, fits, 0);
    }
    if (e->policy == LEAST_LOADED)
        return e->free_tree[1].lightest[job->tier];

    /* Compare the best possible cost for each of nine bins within each
       locality, not every individual GPU. Narrower ranges win ties. */
    static const int widths[] = {GPUS_PER_RACK, GPUS_PER_CLUSTER, GPUS_PER_REGION, GPUS};
    int best = -1, best_cost = INT32_MAX;
    int src = job->origin_rack * GPUS_PER_RACK;
    for (int level = e->policy == TOPOLOGY_AWARE ? 0 : 3; level < 4; ++level) {
        int width = widths[level], first = (src / width) * width;
        unsigned choices = range_mask(e, first, first + width) & fits;
        while (choices) {
            int bin = __builtin_ctz(choices);
            int tier = bin / MODELS;
            choices &= choices - 1;
            int cost = compute_ms(job, tier, bin % MODELS) + (tier - job->tier) * 380;
            if (cost >= best_cost) continue;
            int id = first_idle(e, 1u << bin, first);
            if (e->policy == TOPOLOGY_AWARE) cost += network_ms(job, id);
            if (cost < best_cost) {
                best = id;
                best_cost = cost;
            }
        }
    }
    return best;
}

static bool earlier(const Engine *e, int a, int b)
{
    int64_t delta = e->cards[a].finish - e->cards[b].finish;
    return delta < 0 || (delta == 0 && a < b);
}

static void set_event(Engine *e, int pos, int id)
{
    e->heap[pos] = id;
    e->cards[id].heap_pos = pos;
}

static void insert_event(Engine *e, int pos, int id)
{
    while (pos > 0 && earlier(e, id, e->heap[(pos - 1) / 2])) {
        int parent = (pos - 1) / 2;
        set_event(e, pos, e->heap[parent]);
        pos = parent;
    }
    set_event(e, pos, id);
}

/* A failed GPU has its old completion removed before retry. It can never
   complete an earlier attempt twice, even after immediate restoration. */
static void remove_event(Engine *e, int id)
{
    int i = e->cards[id].heap_pos;
    e->cards[id].heap_pos = -1;
    int last = e->heap[--e->running];
    if (i == e->running) return;
    if (i && earlier(e, last, e->heap[(i - 1) / 2])) {
        insert_event(e, i, last);
        return;
    }
    while (2 * i + 1 < e->running) {
        int child = 2 * i + 1;
        if (child + 1 < e->running && earlier(e, e->heap[child + 1], e->heap[child]))
            ++child;
        if (!earlier(e, e->heap[child], last)) break;
        set_event(e, i, e->heap[child]);
        i = child;
    }
    set_event(e, i, last);
}

static void push(Queue *q, Job *job)
{
    job->next = NULL;
    if (q->tail) q->tail->next = job;
    else q->head = job;
    q->tail = job;
}

static Job *pop(Queue *q)
{
    Job *job = q->head;
    q->head = job->next;
    if (!q->head) q->tail = NULL;
    return job;
}

static void enqueue(Engine *e, Job *job)
{
    job->enqueued = e->now;
    push(job->task_id[0] ? &e->shadow[job->priority] : &e->pending[job->priority][job->tier], job);
    ++e->queued;
}

/* FIFO within priority, skipping jobs with no eligible memory class. */
static Queue *next_queue(Engine *e)
{
    /* Original frames have first choice of a free GPU, even after a failure. */
    for (int p = 0; p < PRIORITIES; ++p)
        if (e->shadow[p].head) return &e->shadow[p];
    for (int p = 0; p < PRIORITIES; ++p) {
        Queue *oldest = NULL;
        for (int t = 0; t < TIERS; ++t) {
            Queue *q = &e->pending[p][t];
            if (!q->head || e->free_tree[1].lightest[t] < 0) continue;
            if (!oldest || q->head->enqueued < oldest->head->enqueued) oldest = q;
        }
        if (oldest) return oldest;
    }
    return NULL;
}

static void dispatch(Engine *e)
{
    while (e->queued && e->free_tree[1].bins) {
        Queue *q = next_queue(e);
        if (!q) break;
        Job *job = pop(q);
        --e->queued;
        int64_t before = monotonic_ns();
        int id = allocate_gpu(e, job);
        e->scheduler_ns += monotonic_ns() - before;
        assert(id >= 0 && id < e->size);
        e->cursor = (id + 1) % e->size;
        Gpu *g = &e->cards[id];
        assert(!g->job && !g->failed && g->tier >= job->tier);
        int duration = compute_ms(job, g->tier, g->model) + network_ms(job, id);
        job->wait += e->now - job->enqueued;
        g->job = job;
        g->started = e->now;
        g->finish = e->now + duration;
        g->model = job->model;
        insert_event(e, e->running++, id);
        update(e, id);
        if (job->retry) {
            job->retry = false;
            if (--e->awaiting_recovery == 0)
                e->recovery_ms = e->now - e->fault_at;
        }
        if (job->task_id[0]) {
            ++e->pipeline.shadow_running;
            if (e->placement) e->placement(e->observer, job, id, duration);
        }
    }
}

static unsigned random_sample(Engine *e)
{
    e->rng = e->rng * 1664525u + 1013904223u;
    return e->rng >> 8;
}

static bool generate(Engine *e)
{
    Job *job = calloc(1, sizeof *job);
    if (!job) return false;
    job->priority = random_sample(e) % PRIORITIES;
    job->tier = random_sample(e) % TIERS;
    job->model = random_sample(e) % MODELS;
    job->service_ms = 1400 + (int)(random_sample(e) % 2001);
    job->bytes = 40960 + (int)(random_sample(e) % 300000);
    job->origin_rack = (int)(random_sample(e) % (e->size / GPUS_PER_RACK));
    job->arrival = e->now;
    ++e->generated;
    ++e->submitted;
    enqueue(e, job);
    return true;
}

bool engine_shadow(Engine *e, const char *task_id, int ms, int priority, int bytes)
{
    Pipeline *p = &e->pipeline;
    if (!task_id || !*task_id || strlen(task_id) >= sizeof(((Job *)0)->task_id) ||
        priority < 0 || priority >= PRIORITIES || ms < 1 || ms > 600000 ||
        bytes < 0 || bytes > 16777216 ||
        p->shadow_submitted - p->shadow_completed - p->shadow_running >= 256)
        return false;
    Job *job = calloc(1, sizeof *job);
    if (!job) return false;
    strcpy(job->task_id, task_id);
    job->service_ms = ms;
    job->priority = priority;
    job->bytes = bytes;
    job->arrival = e->now;
    ++e->submitted;
    ++p->shadow_submitted;
    enqueue(e, job);
    dispatch(e);
    return true;
}

/* Replay the latest sample sizes through a fixed-size virtual fleet at 1 Hz.
   Leases expire on the wall clock. Playback speed changes virtual time only.
   Neither image bytes nor model calls are duplicated. */
void engine_expire(Engine *e, int64_t wall_ms)
{
    Pipeline *p = &e->pipeline;
    p->sources = 0;
    for (int i = 0; i < VIDEO_INPUTS; i++) {
        if (p->expires[i] <= wall_ms) p->bytes[i] = 0;
        if (p->bytes[i]) ++p->sources;
    }
}

bool engine_frame(Engine *e, int id, int bytes, int64_t wall_ms)
{
    if (e->count || id < 1 || id > VIDEO_INPUTS || bytes < 1 || bytes > 4*1024*1024)
        return false;
    Pipeline *p = &e->pipeline;
    engine_expire(e, wall_ms);
    if (!p->sources) {
        p->start_ms = e->now;
        p->issued = 0;
    }
    if (!p->bytes[id-1]) ++p->sources;
    p->bytes[id-1] = bytes;
    p->expires[id-1] = wall_ms + SOURCE_TTL_MS;
    ++p->frames;
    return true;
}

static int output_bytes(const Job *job)
{
    return 2048 + (job->bytes + 15) / 16;
}

/* A finite pool handles each step. Simulated I/O includes a fixed access
   latency plus a transfer per 128 KiB read / 64 KiB written. Decode varies
   with input size and the virtual inference workload. */
static void stage_enter(Engine *e, Stage *s, Job *job)
{
    if (s->running == s->capacity) {
        push(&s->pending, job);
        ++s->queued;
        return;
    }
    int blocks = (job->bytes + 131071) / 131072;
    int ms = s == &e->pipeline.read ? 7 + blocks :
             s == &e->pipeline.cpu ? 29 + blocks + job->service_ms % 15 :
             6 + (output_bytes(job) + 65535) / 65536;
    job->ready = e->now + ms;
    Job **at = &s->active;
    while (*at && (*at)->ready <= job->ready) at = &(*at)->next;
    job->next = *at;
    *at = job;
    ++s->running;
}

static void stage_finish(Engine *e, Stage *s)
{
    Job *job = s->active;
    s->active = job->next;
    --s->running;
    ++s->completed;
    if (s->queued) {
        --s->queued;
        stage_enter(e, s, pop(&s->pending));
    }
    if (s == &e->pipeline.read) {
        s->bytes += job->bytes;
        stage_enter(e, &e->pipeline.cpu, job);
    } else if (s == &e->pipeline.cpu) {
        ++e->submitted;
        enqueue(e, job);
    } else {
        s->bytes += output_bytes(job);
        free(job);
    }
}

static bool sample_stream(Engine *e)
{
    Pipeline *p = &e->pipeline;
    ++p->issued;
    /* Bound admission even when all racks are offline. No admitted task
       is discarded and real shadow requests have their own queue. */
    if (p->submitted - p->write.completed >= 2 * e->size) {
        ++p->dropped;
        return true;
    }
    while (!p->bytes[p->cursor]) p->cursor = (p->cursor + 1) % VIDEO_INPUTS;
    Job *job = calloc(1, sizeof *job);
    if (!job) return false;
    job->bytes = p->bytes[p->cursor];
    p->cursor = (p->cursor + 1) % VIDEO_INPUTS;
    job->arrival = e->now;
    job->priority = PRIORITIES - 1;
    job->tier = random_sample(e) % TIERS;
    job->model = random_sample(e) % MODELS;
    job->service_ms = 1400 + (int)(random_sample(e) % 2001);
    job->origin_rack = (int)(random_sample(e) % (e->size / GPUS_PER_RACK));
    ++p->submitted;
    stage_enter(e, &p->read, job);
    return true;
}

void engine_init(Engine *e, int size, int count, enum Policy policy)
{
    memset(e, 0, sizeof *e);
    e->size = size;
    e->count = count;
    e->policy = policy;
    e->rng = 20261214;
    e->pipeline.read.capacity = 192;
    e->pipeline.cpu.capacity = 384;
    e->pipeline.write.capacity = 64;
    for (int i = 0; i < size; ++i) {
        e->cards[i].tier = i % TIERS;
        e->cards[i].model = (i / TIERS) % MODELS;
        e->cards[i].heap_pos = -1;
    }
    for (int i = 0; i < TREE_LEAVES; ++i) leaf(e, i);
    for (int i = TREE_LEAVES - 1; i; --i) merge(e, i);
}

static void clear_jobs(Job *job)
{
    while (job) {
        Job *next = job->next;
        free(job);
        job = next;
    }
}

void engine_clear(Engine *e)
{
    for (int i = 0; i < e->size; ++i)
        free(e->cards[i].job);
    for (int p = 0; p < PRIORITIES; ++p) {
        clear_jobs(e->shadow[p].head);
        for (int t = 0; t < TIERS; ++t) clear_jobs(e->pending[p][t].head);
    }
    Stage *stages[] = {&e->pipeline.read, &e->pipeline.cpu, &e->pipeline.write};
    for (int i = 0; i < 3; ++i) {
        clear_jobs(stages[i]->active);
        clear_jobs(stages[i]->pending.head);
    }
}

bool engine_finished(const Engine *e)
{
    return e->count > 0 && e->generated == e->count && !e->running && !e->queued;
}

static int64_t next_arrival(const Engine *e)
{
    if (e->generated == e->count) return INT64_MAX;
    int window = e->count == 100000 ? 5000 : 10000;
    return (int64_t)e->generated * window / e->count;
}

static void advance_clock(Engine *e, int64_t at)
{
    int64_t delta = at - e->now;
    assert(delta >= 0);
    e->busy_ms += delta * e->running;
    e->available_ms += delta * (e->size - e->failed);
    e->now = at;
}

bool engine_advance(Engine *e, int64_t target, int budget)
{
    Pipeline *p = &e->pipeline;
    Stage *stages[] = {&p->read, &p->cpu, &p->write};
    while (e->now <= target && budget-- > 0 && !engine_finished(e)) {
        int64_t next = p->sources ? p->start_ms + p->issued * 1000 / VIRTUAL_STREAMS : next_arrival(e);
        Stage *step = NULL;
        if (!e->count) for (int i = 0; i < 3; ++i) {
            Job *head = stages[i]->active;
            if (head && head->ready <= next) {
                step = stages[i];
                next = head->ready;
            }
        }
        int id = e->running ? e->heap[0] : -1;
        bool completion = id >= 0 && e->cards[id].finish <= next;
        if (completion) next = e->cards[id].finish;
        if (next > target || next == INT64_MAX) {
            advance_clock(e, target);
            break;
        }
        advance_clock(e, next);
        if (completion) {
            Gpu *g = &e->cards[id];
            Job *job = g->job;
            remove_event(e, id);
            g->busy += e->now - g->started;
            g->job = NULL;
            update(e, id);
            e->wait_ms += job->wait;
            e->latency[e->completed % MAX_SAMPLES] = e->now - job->arrival;
            ++e->completed;
            if (job->task_id[0]) {
                --p->shadow_running;
                ++p->shadow_completed;
                free(job);
            } else if (!e->count) stage_enter(e, &p->write, job);
            else free(job);
        } else if (step) {
            stage_finish(e, step);
        } else if (!(p->sources ? sample_stream(e) : generate(e))) {
            return false;
        }
        dispatch(e);
    }
    return true;
}

void engine_fault(Engine *e, int first, int span)
{
    assert(first >= 0 && first + span <= e->size);
    if (!e->awaiting_recovery) {
        e->fault_at = e->now;
        e->recovery_ms = 0;
    }
    for (int id = first; id < first + span; ++id) {
        Gpu *g = &e->cards[id];
        if (g->failed) continue;
        g->failed = true;
        ++e->failed;
        if (g->job) {
            remove_event(e, id);
            if (g->job->task_id[0]) --e->pipeline.shadow_running;
            g->busy += e->now - g->started;
            g->job->retry = true;
            ++e->awaiting_recovery;
            ++e->retried;
            enqueue(e, g->job);
            g->job = NULL;
        }
        update(e, id);
    }
    dispatch(e);
}

void engine_restore(Engine *e)
{
    for (int id = 0; id < e->size; ++id) {
        Gpu *g = &e->cards[id];
        if (!g->failed) continue;
        g->failed = false;
        g->model = 0;        /* The baseline model is preloaded during recovery. */
        update(e, id);
    }
    e->failed = 0;
    dispatch(e);
}

static int compare_ms(const void *a, const void *b)
{
    int64_t x = *(const int64_t *)a, y = *(const int64_t *)b;
    return (x > y) - (x < y);
}

int64_t engine_p95(const Engine *e)
{
    int n = e->completed < MAX_SAMPLES ? e->completed : MAX_SAMPLES;
    if (!n) return 0;
    int64_t *values = malloc(sizeof *values * n);
    if (!values) return -1;
    memcpy(values, e->latency, sizeof *values * n);
    qsort(values, n, sizeof *values, compare_ms);
    int64_t p95 = values[(n * 95 + 99) / 100 - 1];
    free(values);
    return p95;
}
