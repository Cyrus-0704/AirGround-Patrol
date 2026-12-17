#pragma once
#include "patrol.h"

void model_start(void);
void model_stop(void);
void model_stats(Json *msg);
const char *model_name(void);
void model_progress(Json *frame, const char *stage, const char *reason);
void model_skip_queued(void);
void model_submit(Json *task, int priority);
void model_describe(Json *frame);
int model_pending(void);
int model_limit(void);
