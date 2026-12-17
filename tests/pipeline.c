/* cc -O2 tests/pipeline.c machine2/gpu_simulator/engine.c -o .work/pipeline-test */
#include "../machine2/gpu_simulator/engine.h"

#include <assert.h>
#include <stdio.h>
#include <stdlib.h>

static void check_stage(const Stage *stage, int64_t in)
{
    assert(in == stage->running + stage->queued + stage->completed);
    assert(stage->running <= stage->capacity);
    assert(!stage->queued || stage->running == stage->capacity);
    int count = 0;
    int64_t previous = 0;
    for (Job *job = stage->active; job; job = job->next) {
        assert(job->ready >= previous);
        previous = job->ready;
        ++count;
    }
    assert(count == stage->running);
    count = 0;
    for (Job *job = stage->pending.head; job; job = job->next) ++count;
    assert(count == stage->queued);
}

static void check_engine(const Engine *e)
{
    const Pipeline *p = &e->pipeline;
    check_stage(&p->read, p->submitted);
    check_stage(&p->cpu, p->read.completed);
    assert(e->submitted == p->cpu.completed + p->shadow_submitted);
    assert(e->submitted == e->completed + e->running + e->queued);
    check_stage(&p->write, e->completed - p->shadow_completed);
    int running = 0, shadow = 0, failed = 0;
    for (int i = 0; i < e->size; ++i) {
        const Gpu *card = &e->cards[i];
        failed += card->failed;
        if (!card->job) continue;
        assert(!card->failed && card->heap_pos >= 0 && card->heap_pos < e->running);
        assert(e->heap[card->heap_pos] == i);
        shadow += card->job->task_id[0] != 0;
        ++running;
    }
    assert(e->running == running && p->shadow_running == shadow && e->failed == failed);
}

static void live(Engine *e, enum Policy policy)
{
    engine_init(e, GPUS, 0, policy);
    assert(!engine_frame(e, 0, 32000, 0) && !engine_frame(e, VIDEO_INPUTS+1, 32000, 0));
    assert(!engine_frame(e, 1, 0, 0) && !engine_frame(e, 1, 4194305, 0));
    assert(engine_advance(e, 100, 3000));
    assert(!e->running && !e->pipeline.frames);
    int low = GPUS, high = 0;
    int64_t started = monotonic_ns();
    for (int t = 0; t < 30000; t += 100) {
        if (t % 1000 == 0) {
            for (int id = 1; id <= VIDEO_INPUTS; id++)
                assert(engine_frame(e, id, id * 12000, t));
            assert(engine_shadow(e, "live", 300, 3, 48000));
        }
        if (t == 7000) engine_fault(e, 0, GPUS_PER_CLUSTER);
        if (t == 12000) engine_restore(e);
        assert(engine_advance(e, t + 200, 20000) && e->now == t + 200);
        check_engine(e);
        if (t >= 4000) {
            if (e->running < low) low = e->running;
            if (e->running > high) high = e->running;
            assert(e->running > GPUS / 2);
        }
    }
    const Pipeline *p = &e->pipeline;
    assert(p->frames == VIDEO_INPUTS*30 && p->sources == VIDEO_INPUTS && p->shadow_completed == 30);
    assert(p->read.bytes > p->write.bytes && p->write.bytes > 0);
    assert(!p->dropped && !e->failed && e->retried > 0);
    printf("policy=%d busy=%d..%d cpu=%d read=%d write=%d submitted=%lld saved=%lld "
           "retried=%d wall_ms=%.2f\n", policy, low, high, p->cpu.running, p->read.running,
           p->write.running, (long long)p->submitted, (long long)p->write.completed,
           e->retried, (monotonic_ns()-started)/1e6);
    engine_expire(e, 29000 + SOURCE_TTL_MS);
    assert(!p->sources && engine_advance(e, 50000, 200000));
    check_engine(e);
    assert(!e->running && !e->queued && p->write.completed == p->submitted);
    engine_clear(e);
}

int main(void)
{
    Engine *e = calloc(1, sizeof *e);
    assert(e);
    for (int policy = 0; policy < POLICIES; ++policy) live(e, policy);
    engine_init(e, GPUS, 0, ROUND_ROBIN);
    Pipeline *p = &e->pipeline;
    p->read.capacity = 16;
    p->cpu.capacity = 48;
    p->write.capacity = 6;
    assert(engine_frame(e, VIDEO_INPUTS, 32000, 0));
    assert(engine_advance(e, 5000, 200000));
    check_engine(e);
    assert(p->read.queued && p->cpu.queued && p->write.queued);
    engine_fault(e, 0, GPUS);
    assert(engine_frame(e, VIDEO_INPUTS, 32000, 5000));
    assert(engine_advance(e, 20000, 300000) && p->dropped > 0);
    assert(p->submitted - p->write.completed <= 2 * GPUS);
    assert(engine_shadow(e, "urgent", 220, 0, 9000));
    engine_expire(e, 11000);
    engine_restore(e);
    assert(p->shadow_running == 1);
    assert(engine_advance(e, 90000, 300000));
    check_engine(e);
    assert(p->submitted == p->write.completed && p->shadow_completed == 1);
    assert(p->read.bytes == p->submitted * 32000);
    assert(p->write.bytes == p->submitted * 4048);
    assert(engine_frame(e, 1, 4194304, 18000) && p->sources == 1);
    assert(engine_advance(e, 90090, 8000));
    check_engine(e);
    engine_clear(e);
    free(e);
    puts("PASS: video leases, 4 policies, stage queues, fault/restore, overload and drain");
}
