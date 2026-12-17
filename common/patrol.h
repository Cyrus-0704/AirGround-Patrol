#pragma once
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include "fleet.h"
#include <json-c/json.h>
#include <string.h>

typedef struct json_object Json;
enum Role { FLIGHT, COMPUTE, GATEWAY };
enum Channel { FLIGHT_VIDEO, FLIGHT_CTRL, AI_VIDEO, AI_CTRL, CHANNELS };
enum Local { UI = 10, CAMERA, CONNECT, DISCONNECT, RESULT, SIMULATOR };
enum { MAX_PACKET = 4 * 1024 * 1024, MAX_HEADER = 4096 };
extern enum Role role;
extern bool replay;

static inline const char *strfield(Json *j, const char *key) {
    const char *s = json_object_get_string(json_object_object_get(j, key));
    return s ? s : "";
}
static inline int number(Json *j, const char *key) {
    return json_object_get_int(json_object_object_get(j, key));
}
static inline int64_t wide(Json *j, const char *key) {
    return json_object_get_int64(json_object_object_get(j, key));
}
static inline const char *encode(Json *j) {
    return json_object_to_json_string_ext(j, JSON_C_TO_STRING_PLAIN);
}
static inline void setstr(Json *j, const char *name, const char *v) {
    json_object_object_add(j, name, json_object_new_string(v));
}
static inline void setnum(Json *j, const char *name, int64_t v) {
    json_object_object_add(j, name, json_object_new_int64(v));
}
static inline bool is(Json *j, const char *name) {
    return strcmp(strfield(j,"type"), name) == 0;
}
int64_t mono_ms(void);
int64_t wall_ms(void);
Json *parse(const void *data, size_t n);
void enqueue(int source, const void *bytes, size_t n);
void send_packet(int channel, const void *bytes, size_t n);
void send_json(int channel, Json *j);
bool connected(int channel);
void dispatch(int source, void *bytes, size_t n);
void network_change(int channel, bool alive);
void tick(void);
int serve(const char *host);
void halt(void);

#ifdef WITH_WEB
void web_start(void);
void web_stop(void);
void replay_reset(void);
void web_send(bool video, const void *data, size_t n);
unsigned char *transcode(Json *header, const unsigned char *jpeg, size_t n, size_t *out_n);
#endif
#ifdef WITH_COMPUTE
void compute_start(void);
void compute_stop(void);
void compute_tick(void);
void compute_event(int source, Json *msg);
void sample_frame(Json *header, const unsigned char *payload, size_t n);
extern int sim_socket;
#endif
void record_open(const char *path, bool playback);
void record_event(int source, const void *data, size_t n);
void replay_tick(void);
void record_close(void);
