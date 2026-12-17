#include "sim.h"
#include "engine.h"

#include <errno.h>
#include <math.h>
#include <json-c/json.h>
#include <poll.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/resource.h>
#include <sys/socket.h>
#include <unistd.h>

enum Mode { REAL, SHADOW, SIMULATION };
static const char *const mode_names[] = {"REAL", "SHADOW", "SIMULATION"};
static const char *const policy_names[] = {
    "round_robin", "least_loaded", "resource_aware", "topology_aware"
};
static const int scales[] = {1000, 5000, 10000};
enum { BENCH_CASES = 3 * POLICIES, BENCH_COUNT = 50000 };

typedef struct {
    int fd, rack;
    enum Mode mode;
    double speed;
    double target_ms;
    unsigned fault_seed;
    int64_t last_tick;
    int64_t p95_count;
    int64_t p95;
    char last[240];
    Engine *live, *bench;
    json_object *results;
} Simulator;

static void number(json_object *obj, const char *key, int64_t value)
{
    json_object_object_add(obj, key, json_object_new_int64(value));
}

static void decimal(json_object *obj, const char *key, double value)
{
    char rounded[64];
    snprintf(rounded, sizeof rounded, "%.3f", value);
    json_object_object_add(obj, key, json_object_new_double_s(value, rounded));
}

static void string(json_object *obj, const char *key, const char *value)
{
    json_object_object_add(obj, key, json_object_new_string(value));
}

static const char *text_field(json_object *obj, const char *key)
{
    json_object *v = json_object_object_get(obj, key);
    return json_object_is_type(v, json_type_string) ? json_object_get_string(v) : "";
}

static int integer(json_object *obj, const char *key)
{
    json_object *v = json_object_object_get(obj, key);
    return json_object_is_type(v, json_type_int) ? json_object_get_int(v) : -1;
}

static void emit(const Simulator *s, json_object *obj)
{
    const char *payload = json_object_to_json_string_ext(obj, JSON_C_TO_STRING_PLAIN);
    size_t len = strlen(payload);
    /* A lagging dashboard must not hold up the compute process. */
    if (len <= 64000)
        send(s->fd, payload, len, MSG_DONTWAIT | MSG_NOSIGNAL);
    json_object_put(obj);
}

static void notice(Simulator *s, const char *message)
{
    json_object *obj = json_object_new_object();
    string(obj, "type", "NOTICE");
    string(obj, "message", message);
    emit(s, obj);
}

static void placement(void *user, const Job *job, int gpu, int duration)
{
    Simulator *s = user;
    snprintf(s->last, sizeof s->last, "%s → GPU-%04d · %d ms", job->task_id, gpu, duration);
    json_object *obj = json_object_new_object();
    string(obj, "type", "PLACEMENT");
    string(obj, "task_id", job->task_id);
    number(obj, "gpu", gpu);
    number(obj, "ms", duration);
    emit(s, obj);
}

static void reset_run(Simulator *s, enum Mode mode, int count)
{
    Engine *e = s->live;
    enum Policy policy = e->policy;
    engine_clear(e);
    engine_init(e, GPUS, count, policy);
    e->placement = placement;
    e->observer = s;
    s->mode = mode;
    s->target_ms = 0;
    s->last_tick = monotonic_ns();
    s->p95_count = 0;
    s->p95 = 0;
    s->fault_seed = 20261214;
    snprintf(s->last, sizeof s->last, "%s · %d GPU", mode_names[mode], GPUS);
    if (count)
        snprintf(s->last, sizeof s->last, "已启动 %d 个合成任务", count);
}

static double utilization(const Engine *e)
{
    return e->available_ms ? 100.0 * e->busy_ms / e->available_ms : 0;
}

static double throughput(const Engine *e)
{
    return e->now ? 1000.0 * e->completed / e->now : 0;
}

static double average_wait(const Engine *e)
{
    return e->completed ? (double)e->wait_ms / e->completed : 0;
}

static void metrics(json_object *obj, const Engine *e, int64_t p95)
{
    string(obj, "scheduler", policy_names[e->policy]);
    number(obj, "size", e->size);
    number(obj, "count", e->count);
    number(obj, "completed", e->completed);
    decimal(obj, "avg_wait_ms", average_wait(e));
    number(obj, "p95_ms", p95);
    decimal(obj, "utilization", utilization(e));
    decimal(obj, "throughput", throughput(e));
    decimal(obj, "schedule_ms", e->scheduler_ns / 1e6);
}

static void report_stage(json_object *obj, const char *name, const Stage *s)
{
    json_object *stage = json_object_new_object();
    number(stage, "capacity", s->capacity);
    number(stage, "running", s->running);
    number(stage, "queued", s->queued);
    number(stage, "completed", s->completed);
    json_object_object_add(obj, name, stage);
}

static void report_pipeline(json_object *obj, const Simulator *s)
{
    const Engine *e = s->live;
    const Pipeline *p = &e->pipeline;
    json_object *flow = json_object_new_object();
    json_object_object_add(flow, "active", json_object_new_boolean(p->sources != 0));
    number(flow, "sources", p->sources);
    number(flow, "frames", p->frames);
    number(flow, "rate", p->sources ? VIRTUAL_STREAMS : 0);
    number(flow, "submitted", p->submitted);
    number(flow, "completed", p->write.completed);
    number(flow, "dropped", p->dropped);
    report_stage(flow, "read", &p->read);
    report_stage(flow, "cpu", &p->cpu);
    report_stage(flow, "write", &p->write);
    number(flow, "read_bytes", p->read.bytes);
    number(flow, "write_bytes", p->write.bytes);
    number(flow, "gpu_submitted", p->cpu.completed);
    number(flow, "gpu_completed", s->mode == SHADOW ? e->completed - p->shadow_completed : 0);
    number(flow, "gpu_running", s->mode == SHADOW ? e->running - p->shadow_running : 0);
    number(flow, "shadow_submitted", p->shadow_submitted);
    number(flow, "shadow_completed", p->shadow_completed);
    number(flow, "shadow_running", p->shadow_running);
    json_object_object_add(obj, "pipeline", flow);
}

static void snapshot(Simulator *s)
{
    const Engine *e = s->live;
    json_object *obj = json_object_new_object();
    if (s->p95_count != e->completed) {
        s->p95 = engine_p95(e);
        s->p95_count = e->completed;
    }
    string(obj, "type", "CLUSTER");
    string(obj, "mode", mode_names[s->mode]);
    metrics(obj, e, s->p95);
    report_pipeline(obj, s);
    number(obj, "total", e->size);
    number(obj, "running", e->running);
    number(obj, "failed", e->failed);
    number(obj, "idle", e->size - e->running - e->failed);
    number(obj, "queued", e->queued);
    number(obj, "submitted", e->submitted);
    number(obj, "retried", e->retried);
    number(obj, "recovering", e->awaiting_recovery);
    number(obj, "recovery_ms", e->awaiting_recovery ? e->now - e->fault_at : e->recovery_ms);
    number(obj, "sim_ms", e->now);
    decimal(obj, "speed", s->speed);
    string(obj, "last", s->last);
    json_object_object_add(obj, "benchmarks", json_object_get(s->results));
    json_object_object_add(obj, "benchmarking", json_object_new_boolean(s->bench != NULL));
    json_object *racks = json_object_new_array();
    char states[GPUS_PER_RACK + 1] = {0};
    for (int r = 0; r < GPUS / GPUS_PER_RACK; ++r) {
        int running = 0, failed = 0;
        for (int i = 0; i < GPUS_PER_RACK; ++i) {
            const Gpu *g = &e->cards[r * GPUS_PER_RACK + i];
            running += g->job != NULL;
            failed += g->failed;
            if (r == s->rack) states[i] = g->failed ? 'F' : (g->job ? 'R' : 'I');
        }
        json_object *rack = json_object_new_object();
        number(rack, "running", running);
        number(rack, "failed", failed);
        json_object_array_add(racks, rack);
    }
    json_object_object_add(obj, "racks", racks);
    json_object *detail = json_object_new_object();
    number(detail, "rack", s->rack);
    string(detail, "states", states);
    json_object_object_add(obj, "detail", detail);
    emit(s, obj);
}

/* Benchmark slices share the single simulator thread. Live state, RNG and
   statistics stay isolated, so sampling and failure control remain responsive. */
static void stop_benchmark(Simulator *s)
{
    if (s->bench) {
        engine_clear(s->bench);
        free(s->bench);
        s->bench = NULL;
    }
}

static void benchmark_slice(Simulator *s)
{
    Engine *b = s->bench;
    if (!engine_advance(b, INT64_C(10000000), 3000)) {
        stop_benchmark(s);
        notice(s, "对照实验内存不足");
        return;
    }
    if (!engine_finished(b)) return;
    json_object *row = json_object_new_object();
    metrics(row, b, engine_p95(b));
    json_object_array_add(s->results, row);
    int next = (int)json_object_array_length(s->results);
    if (next == BENCH_CASES) {
        stop_benchmark(s);
        snprintf(s->last, sizeof s->last, "四种策略与三种集群规模对照完成");
    } else {
        engine_init(b, scales[next / POLICIES], BENCH_COUNT, next % POLICIES);
    }
}

static bool handle_fault(Simulator *s, json_object *obj)
{
    const char *scope = text_field(obj, "scope");
    int span = 0;
    if (!strcmp(scope, "gpu")) span = 1;
    if (!strcmp(scope, "node")) span = 4;
    if (!strcmp(scope, "rack")) span = GPUS_PER_RACK;
    if (!strcmp(scope, "cluster")) span = GPUS_PER_CLUSTER;
    if (!span || s->mode == REAL) return false;
    int index = integer(obj, "index");
    if (!json_object_object_get(obj, "index")) {
        s->fault_seed = s->fault_seed * 1664525u + 1013904223u;
        index = (int)((s->fault_seed >> 8) % (GPUS / span));
    }
    if (index < 0 || index >= GPUS / span) return false;
    int before = s->live->retried;
    engine_fault(s->live, index * span, span);
    snprintf(s->last, sizeof s->last, "%s-%d 离线 · %d 项重新排队",
             scope, index, s->live->retried - before);
    return true;
}

static bool command(Simulator *s, json_object *obj)
{
    const char *cmd = text_field(obj, "cmd");
    if (!strcmp(cmd, "MODE")) {
        for (int i = REAL; i <= SIMULATION; ++i) {
            if (strcmp(text_field(obj, "mode"), mode_names[i])) continue;
            if ((enum Mode)i != s->mode) reset_run(s, i, 0);
            return true;
        }
        return false;
    }
    if (!strcmp(cmd, "SCHEDULER")) {
        for (int i = 0; i < POLICIES; ++i) {
            if (strcmp(text_field(obj, "scheduler"), policy_names[i])) continue;
            s->live->policy = i;
            snprintf(s->last, sizeof s->last, "调度策略 · %s", policy_names[i]);
            return true;
        }
        return false;
    }
    if (!strcmp(cmd, "LOAD")) {
        int n = integer(obj, "count");
        if (n != 10000 && n != 50000 && n != 100000) return false;
        reset_run(s, SIMULATION, n);
    } else if (!strcmp(cmd, "FAULT")) {
        return handle_fault(s, obj);
    } else if (!strcmp(cmd, "RESTORE")) {
        engine_restore(s->live);
        snprintf(s->last, sizeof s->last, "故障设备已恢复");
    } else if (!strcmp(cmd, "RESET")) {
        reset_run(s, s->mode, 0);
    } else if (!strcmp(cmd, "DETAIL")) {
        int rack = integer(obj, "rack");
        if (rack < 0 || rack >= GPUS / GPUS_PER_RACK) return false;
        s->rack = rack;
    } else if (!strcmp(cmd, "SPEED")) {
        double speed = json_object_get_double(json_object_object_get(obj, "speed"));
        if (speed != 0.25 && speed != 0.5 && speed != 1 && speed != 2 && speed != 4)
            return false;
        s->speed = speed;
    } else if (!strcmp(cmd, "BENCHMARK")) {
        if (s->bench) return true;
        s->bench = calloc(1, sizeof(Engine));
        if (!s->bench) return false;
        json_object_put(s->results);
        s->results = json_object_new_array();
        engine_init(s->bench, scales[0], BENCH_COUNT, ROUND_ROBIN);
        snprintf(s->last, sizeof s->last, "正在对比 12 组相同负载");
    } else {
        return false;
    }
    return true;
}

static bool receive(Simulator *s)
{
    char buffer[64001];
    ssize_t n = recv(s->fd, buffer, sizeof buffer - 1, MSG_TRUNC | MSG_DONTWAIT);
    if (n < 0) return errno == EAGAIN || errno == EINTR;
    if (!n) return false;
    if (n >= (ssize_t)sizeof buffer) return true;
    buffer[n] = 0;
    json_object *obj = json_tokener_parse(buffer);
    if (!json_object_is_type(obj, json_type_object)) {
        json_object_put(obj);
        return true;
    }
    const char *type = text_field(obj, "type");
    if (!strcmp(type, "SIM")) {
        if (!command(s, obj)) notice(s, "请核对仿真模式和操作参数");
        snapshot(s);
    } else if (!strcmp(type, "SHADOW_FRAME") && s->mode == SHADOW) {
        bool was_active = s->live->pipeline.sources != 0;
        if (!engine_frame(s->live, integer(obj, "id"), integer(obj, "bytes"), monotonic_ns()/1000000))
            notice(s, "巡检视频源或帧大小无效");
        else if (!was_active)
            snprintf(s->last, sizeof s->last, "收到图传 · 已启动 %d 路虚拟巡检", VIRTUAL_STREAMS);
    } else if (!strcmp(type, "SHADOW_TASK") && s->mode == SHADOW) {
        double duration = json_object_get_double(json_object_object_get(obj, "ms"));
        int ms = isfinite(duration) && duration >= 1 && duration <= 600000 ? (int)duration : -1;
        if (!engine_shadow(s->live, text_field(obj, "task_id"), ms,
                           integer(obj, "priority"), integer(obj, "bytes")))
            notice(s, "影子任务参数无效或队列已满");
    }
    json_object_put(obj);
    return true;
}

int sim_main(int fd)
{
    Simulator s = {.fd = fd, .speed = 1, .live = calloc(1, sizeof(Engine))};
    if (!s.live) return 1;
    s.results = json_object_new_array();
    setpriority(PRIO_PROCESS, 0, 5);
    reset_run(&s, SHADOW, 0);
    struct pollfd channel = {.fd = fd, .events = POLLIN};
    int64_t next_update = 0;
    int code = 0;
    for (;;) {
        int64_t now = monotonic_ns();
        s.target_ms += s.speed * ((now - s.last_tick) / 1e6);
        s.last_tick = now;
        if (s.mode == SHADOW && s.live->pipeline.sources) {
            engine_expire(s.live, now / 1000000);
            if (!s.live->pipeline.sources)
                snprintf(s.last, sizeof s.last, "图传已中断 · 停止生成新任务，处理余下队列");
        }
        if (s.mode != REAL && !engine_advance(s.live, (int64_t)s.target_ms, 4000)) {
            notice(&s, "仿真内存不足，已停止实验");
            reset_run(&s, SHADOW, 0);
        }
        if (s.bench) benchmark_slice(&s);
        if (now >= next_update) {
            snapshot(&s);
            next_update = now + 500000000;
        }
        int timeout = s.bench ? 1 : 30;
        if (s.mode != REAL && !engine_finished(s.live) && s.live->now < (int64_t)s.target_ms)
            timeout = 0;
        int rc = poll(&channel, 1, timeout);
        if (rc < 0) {
            if (errno == EINTR) continue;
            code = 1;
            break;
        }
        if (channel.revents & (POLLHUP | POLLNVAL | POLLERR)) break;
        if ((channel.revents & POLLIN) && !receive(&s)) break;
    }
    stop_benchmark(&s);
    engine_clear(s.live);
    free(s.live);
    json_object_put(s.results);
    close(fd);
    return code;
}

static bool consistent(const Engine *e)
{
    if (e->submitted != e->completed + e->queued + e->running) return false;
    if (e->running + e->failed > e->size) return false;
    int failed = 0, running = 0;
    for (int id = 0; id < e->size; ++id) {
        const Gpu *gpu = &e->cards[id];
        failed += gpu->failed;
        if (!gpu->job) continue;
        ++running;
        if (gpu->failed || gpu->tier < gpu->job->tier || gpu->heap_pos < 0 ||
            gpu->heap_pos >= e->running || e->heap[gpu->heap_pos] != id) return false;
    }
    return failed == e->failed && running == e->running;
}

static bool fault_test(Engine *e, enum Policy policy)
{
    engine_init(e, GPUS, 100000, policy);
    if (!engine_advance(e, 2200, 300000) || !consistent(e)) return false;
    int scopes[] = {1, 4, 100, 500};
    int start = 0;
    for (int i = 0; i < 4; ++i) {
        int first = i * GPUS_PER_CLUSTER;
        engine_fault(e, first, scopes[i]);
        engine_fault(e, first, scopes[i]); /* Repeat must be idempotent. */
        start += scopes[i];
        if (e->failed != start || !consistent(e)) return false;
    }
    if (!e->retried || !engine_advance(e, 4300, 300000)) return false;
    engine_restore(e);
    return consistent(e) && !e->failed && engine_advance(e, 1000000, 300000) &&
           consistent(e) && e->completed == 100000 && !e->awaiting_recovery;
}

/* A bounded burst for the standalone and joint-load tests. The Python runner
   repeats the same deterministic input for as long as inference is active. */
int sim_load(void)
{
    Engine *e = calloc(1, sizeof *e);
    if (!e) return 1;
    setpriority(PRIO_PROCESS, 0, 5);
    int64_t start = monotonic_ns();
    engine_init(e, GPUS, 100000, TOPOLOGY_AWARE);
    bool ok = engine_advance(e, 10000000, 300000) && engine_finished(e) && consistent(e);
    if (ok)
        printf("{\"count\":%lld,\"schedule_ms\":%.3f,\"wall_ms\":%.3f}\n",
               (long long)e->completed, e->scheduler_ns / 1e6, (monotonic_ns() - start) / 1e6);
    engine_clear(e);
    free(e);
    return ok ? 0 : 1;
}

int sim_test(void)
{
    Engine *e = calloc(1, sizeof *e);
    if (!e) return 1;
    int rc = 1;
    for (int p = 0; p < POLICIES; ++p) {
        if (!fault_test(e, p)) goto done;
    }
    engine_init(e, GPUS, 0, ROUND_ROBIN);
    if (!engine_shadow(e, "UAV-01-42", 1000, 1, 48000)) goto done;
    engine_fault(e, 0, GPUS);
    if (e->queued != 1 || e->running || !consistent(e)) goto done;
    if (!engine_advance(e, 2800, 1000)) goto done;
    engine_restore(e);
    if (!engine_advance(e, 5000, 1000) || e->recovery_ms != 2800 ||
        e->completed != 1 || !consistent(e)) goto done;
    fprintf(stderr, "PASS fault/retry, no duplicate completion, resource conservation, shadow recovery\n");
    puts("size,scheduler,completed,avg_wait_ms,p95_ms,utilization_pct,throughput_tps,schedule_ms");
    for (int i = 0; i < BENCH_CASES; ++i) {
        int size = scales[i / POLICIES], p = i % POLICIES;
        engine_init(e, size, BENCH_COUNT, p);
        if (!engine_advance(e, 10000000, 200000) || !consistent(e) ||
            !engine_finished(e) || e->completed != BENCH_COUNT) goto done;
        int64_t wait = e->wait_ms, duration = e->now, busy = e->busy_ms;
        printf("%d,%s,%lld,%.3f,%lld,%.3f,%.3f,%.3f\n", size, policy_names[p],
               (long long)e->completed, average_wait(e), (long long)engine_p95(e), utilization(e),
               throughput(e), e->scheduler_ns / 1e6);
        engine_init(e, size, BENCH_COUNT, p);
        for (int t = 0; !engine_finished(e) && t < 10000000; t += 1000)
            if (!engine_advance(e, t, 12345)) goto done;
        if (!engine_finished(e) || !consistent(e) || e->wait_ms != wait ||
            e->now != duration || e->busy_ms != busy) goto done;
    }
    fprintf(stderr, "PASS 4 policies x 3 scales, identical results across timer granularity\n");
    rc = 0;
done:
    if (rc) fprintf(stderr, "FAIL simulator policy=%s size=%d done=%lld\n",
                    policy_names[e->policy], e->size, (long long)e->completed);
    engine_clear(e);
    free(e);
    return rc;
}
