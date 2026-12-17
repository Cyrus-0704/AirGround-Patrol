#ifndef PATROL_SIM_ENGINE_H
#define PATROL_SIM_ENGINE_H

#include <stdbool.h>
#include <stdint.h>
#include "../../common/fleet.h"

enum {
    GPUS = 10000, GPUS_PER_RACK = 100, GPUS_PER_CLUSTER = 500,
    GPUS_PER_REGION = 2500, TIERS = 3, MODELS = 3, PRIORITIES = 4,
    TREE_LEAVES = 16384, MAX_SAMPLES = 100000,
    VIDEO_INPUTS = FLEET_SIZE, VIRTUAL_STREAMS = 4096, SOURCE_TTL_MS = 6000
};

enum Policy { ROUND_ROBIN, LEAST_LOADED, RESOURCE_AWARE, TOPOLOGY_AWARE, POLICIES };

typedef struct Job {
    struct Job *next;
    int64_t arrival, enqueued, wait, ready;
    int tier, model, origin_rack, service_ms, priority, bytes;
    bool retry;
    char task_id[128];         /* Empty for generated load. */
} Job;

typedef struct {
    Job *head, *tail;
} Queue;

typedef struct {
    Job *active;             /* Ordered by service completion time. */
    Queue pending;
    int capacity, running, queued;
    int64_t completed, bytes;
} Stage;

typedef struct {
    int bytes[VIDEO_INPUTS], sources, cursor;
    int64_t expires[VIDEO_INPUTS]; /* Monotonic time, independent of simulation speed. */
    int64_t frames, start_ms, issued, submitted, dropped;
    int64_t shadow_submitted, shadow_completed;
    int shadow_running;
    Stage read, cpu, write;
} Pipeline;

typedef struct {
    Job *job;
    int tier, model, heap_pos;
    int64_t finish, started, busy;
    bool failed;
} Gpu;

typedef struct {
    unsigned bins;             /* Bit for each (memory tier, resident model) pair. */
    int lightest[TIERS];       /* Idle GPU with least historical work per minimum tier. */
} FreeSet;

typedef struct {
    int size, count, generated, running, failed, queued, retried;
    int64_t submitted, completed;
    int cursor, awaiting_recovery;
    int64_t now, busy_ms, available_ms, wait_ms, recovery_ms, fault_at, scheduler_ns;
    unsigned rng;
    enum Policy policy;
    Queue pending[PRIORITIES][TIERS];
    Queue shadow[PRIORITIES];
    Pipeline pipeline;
    Gpu cards[GPUS];
    FreeSet free_tree[TREE_LEAVES * 2];
    int heap[GPUS];            /* Completion events, indexed by Gpu.heap_pos. */
    int64_t latency[MAX_SAMPLES];
    void (*placement)(void *, const Job *, int, int);
    void *observer;
} Engine;

void engine_init(Engine *e, int size, int count, enum Policy policy);
void engine_clear(Engine *e);
bool engine_finished(const Engine *e);
bool engine_advance(Engine *e, int64_t target, int budget);
bool engine_shadow(Engine *e, const char *task_id, int ms, int priority, int bytes);
bool engine_frame(Engine *e, int id, int bytes, int64_t wall_ms);
void engine_expire(Engine *e, int64_t wall_ms);
void engine_fault(Engine *e, int first, int span);
void engine_restore(Engine *e);
int64_t engine_p95(const Engine *e);
int64_t monotonic_ns(void);

#endif
