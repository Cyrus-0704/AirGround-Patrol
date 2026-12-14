#include "patrol.h"
#include <arpa/inet.h>
#include <stdio.h>
#include <stdlib.h>
#include <math.h>
#include <unistd.h>

#ifdef WITH_WEB
enum Side { NONE, LOCAL, REMOTE };
typedef struct {
    enum Side side;
    int lease;
    int64_t seq, last, clock_offset;
} Owner;
static const char *names[] = {"", "local", "remote"};
static Owner owners[3];
static int next_lease;
static bool flight_page;
static int64_t last_telemetry, last_status;
static Json *world, *last_cluster, *last_model, *benchmark;
static int last_frame[3];
static char runs[3][80];

static void display(Json *j) {
    if (!j) return;
    const char *s = encode(j);
    web_send(false, s, strlen(s));
}
static void to_plane(Json *j) {
    if (role == GATEWAY) send_json(FLIGHT_CTRL, j);
    else display(j);
}
static void status(void) {
    Json *j = json_object_new_object(), *ids = json_object_new_array(), *leases = json_object_new_array();
    setstr(j, "type", "STATUS");
    json_object_object_add(j, "gateway", json_object_new_boolean(role == GATEWAY || connected(FLIGHT_CTRL)));
    json_object_object_add(j, "flight", json_object_new_boolean(flight_page));
    json_object_object_add(j, "compute", json_object_new_boolean(connected(AI_CTRL) && connected(AI_VIDEO)));
    json_object_object_add(j, "replay", json_object_new_boolean(replay));
    json_object_object_add(j, "local_input", json_object_new_boolean(true));
    for (int i=0; i<3; ++i) {
        json_object_array_add(ids, json_object_new_string(names[owners[i].side]));
        json_object_array_add(leases, json_object_new_int(owners[i].lease));
    }
    json_object_object_add(j,"owners",ids);
    json_object_object_add(j,"leases",leases);
    display(j);
    if (role == GATEWAY) send_json(FLIGHT_CTRL,j);
    json_object_put(j);
    last_status = mono_ms();
}
static void notify_side(enum Side side, const char *message) {
    Json *j = json_object_new_object();
    setstr(j, "type", "NOTICE");
    setstr(j, "message", message);
    if (side == LOCAL) to_plane(j);
    else display(j);
    json_object_put(j);
}
static void force_keyframe(void) {
    Json *j = json_tokener_parse("{\"type\":\"CONTROL\",\"cmd\":\"KEYFRAME\",\"id\":1}");
    to_plane(j);
    json_object_put(j);
}
static void release(int i) {
    if (!owners[i].side) return;
    Json *j = json_tokener_parse("{\"type\":\"CONTROL\",\"cmd\":\"RELEASE_CONTROL\"}");
    setnum(j,"id",i+1);
    setnum(j,"lease",owners[i].lease);
    setstr(j,"owner",names[owners[i].side]);
    owners[i] = (Owner){0};
    to_plane(j);
    json_object_put(j);
}
static void release_side(enum Side side) {
    for (int i=0;i<3;i++) if (!side || owners[i].side == side) release(i);
}
static void control(Json *j, enum Side side) {
    int id = number(j,"id");
    const char *cmd = strfield(j,"cmd");
    if (id<1 || id>3 || replay) return;
    if (!flight_page) { notify_side(side,"飞行场景未连接"); return; }
    Owner *o = &owners[id-1];
    setstr(j,"owner",names[side]);
    if (!strcmp(cmd,"TAKE_CONTROL")) {
        if (o->side && o->side != side) { notify_side(side,"该机已由另一端接管"); return; }
        if (o->side == side) { status(); return; }
        release_side(side);
        // Compare elapsed times within this lease. Browser and gateway clocks can differ.
        int64_t now = mono_ms(), stamp = wide(j,"time");
        if (stamp <= 0 || stamp > INT64_MAX/2) stamp = wall_ms();
        *o = (Owner){side, ++next_lease, 0, now, stamp-now};
        setnum(j,"lease",o->lease);
        to_plane(j);
        status();
        return;
    }
    if (!strcmp(cmd,"SET_WEATHER")) {
        const char *preset=strfield(j,"preset");
        if ((!strcmp(preset,"clear") || !strcmp(preset,"cloudy") || !strcmp(preset,"fog")
            || !strcmp(preset,"rain") || !strcmp(preset,"gust"))
            && json_object_is_type(json_object_object_get(j,"speed"),json_type_int)
            && json_object_is_type(json_object_object_get(j,"direction"),json_type_int)
            && number(j,"speed")>=0 && number(j,"speed")<=18
            && number(j,"direction")>=0 && number(j,"direction")<360) to_plane(j);
        else notify_side(side,"天气或风场超出范围");
        return;
    }
    if (!strcmp(cmd,"SET_MISSION")) {
        const char *mission=strfield(j,"mission");
        if (!strcmp(mission,"power") || !strcmp(mission,"slide") || !strcmp(mission,"forest")) to_plane(j);
        return;
    }
    if (!strcmp(cmd,"TOGGLE_TOWER") || !strcmp(cmd,"TOGGLE_SLIDE") ||
        !strcmp(cmd,"CAPTURE") || !strcmp(cmd,"KEYFRAME") || !strcmp(cmd,"SPAWN_FIRE")
        || !strcmp(cmd,"SPAWN_SMOKE") || !strcmp(cmd,"CLEAR_EVENT")) {
        if (!strcmp(cmd,"CAPTURE") && !connected(AI_CTRL) && role == GATEWAY)
            notify_side(side,"算力端离线，暂时无法分析");
        else to_plane(j);
        return;
    }
    if (o->side && o->side != side) { notify_side(side,"请先让当前驾驶端释放控制权"); return; }
    if (o->side && number(j,"lease") != o->lease) return;
    if (!strcmp(cmd,"LOCAL_INPUT") && side==LOCAL) {
        // Motion has already been applied at the flight console. This is only a
        // lease heartbeat. It can never move an aircraft or claim an unowned one.
        int64_t seq=wide(j,"seq");
        if (o->side==LOCAL && seq>o->seq) {
            o->seq=seq;
            o->last=mono_ms();
        }
    } else if (!strcmp(cmd,"MANUAL_MOVE")) {
        int64_t seq = wide(j,"seq");
        int64_t now = mono_ms(), stamp = wide(j,"time");
        int64_t expected = now + o->clock_offset;
        if (!o->side || seq <= o->seq || stamp <= 0 ||
            stamp < expected-500 || stamp > expected+500) return;
        // Browser and WSL monotonic clocks may advance at different rates.
        // Track gradual drift from accepted samples only, not from a single late burst.
        o->clock_offset += (stamp-expected)/8;
        o->seq = seq;
        o->last = now;
        to_plane(j);
    } else if (!strcmp(cmd,"CAMERA_ROTATE")) {
        to_plane(j);
    } else if (!strcmp(cmd,"RELEASE_CONTROL")) {
        release(id-1);
        status();
    } else if (!strcmp(cmd,"AUTO_PATROL") || !strcmp(cmd,"RETURN_HOME") || !strcmp(cmd,"HOVER")) {
        *o = (Owner){0};
        to_plane(j);
        status();
    }
}
static void remember(Json **slot, Json *j) {
    json_object_put(*slot);
    *slot = json_object_get(j);
}
void replay_reset(void) {
    memset(last_frame,0,sizeof(last_frame));
    remember(&world,NULL);
    remember(&last_cluster,NULL);
    remember(&last_model,NULL);
    remember(&benchmark,NULL);
    flight_page=false;
    Json *reset=json_tokener_parse("{\"type\":\"REPLAY_RESET\"}");
    display(reset);
    json_object_put(reset);
    status();
}
static void relay(int source, Json *j) {
    if (source == UI && is(j,"PING")) {
        setstr(j,"type","PONG");
        display(j);
        return;
    }
    if (replay && source == UI) return;
    if (source == UI && role == GATEWAY && is(j,"FLIGHT_PING")) {
        send_json(FLIGHT_CTRL,j);
        return;
    }
    if (source == FLIGHT_CTRL && role == FLIGHT && is(j,"FLIGHT_PING")) {
        setstr(j,"type","FLIGHT_PONG");
        send_json(FLIGHT_CTRL,j);
        return;
    }
    if (source == FLIGHT_CTRL && role == GATEWAY && is(j,"FLIGHT_PONG")) {
        display(j);
        return;
    }
    if (role == FLIGHT) {
        if (source == FLIGHT_CTRL) { display(j); return; }
        if (source != UI) return;
        if (is(j,"WORLD")) remember(&world,j);
        if (is(j,"CONTROL") && !connected(FLIGHT_CTRL)) control(j,LOCAL);
        else if (is(j,"WORLD") || is(j,"TELEMETRY") || is(j,"CONTROL")) send_json(FLIGHT_CTRL,j);
        return;
    }
    if (source == UI && is(j,"SIM")) {
        if (!connected(AI_CTRL)) notify_side(REMOTE,"算力端未连接");
        else send_json(AI_CTRL,j);
        return;
    }
    if ((source == UI || source == FLIGHT_CTRL) && is(j,"CONTROL")) {
        if (!replay) control(j, source == UI ? REMOTE : LOCAL);
        return;
    }
    if (source == FLIGHT_CTRL) {
        if (is(j,"TELEMETRY")) {
            last_telemetry = mono_ms();
            if (!flight_page) { flight_page = true; status(); }
        } else if (is(j,"WORLD")) remember(&world,j);
        else if (is(j,"FLIGHT_OFFLINE")) {
            flight_page = false;
            release_side(NONE);
            status();
        } else return;
    } else if (source == AI_CTRL) {
        if (is(j,"CLUSTER")) remember(&last_cluster,j);
        if (is(j,"MODEL")) remember(&last_model,j);
        if (is(j,"BENCH_AI")) remember(&benchmark,j);
    } else return;
    display(j);
}
#endif

void network_change(int i, bool alive) {
    printf("TCP %d %s\n",9001+i,alive?"online":"offline");
#ifdef WITH_WEB
    if (role == COMPUTE) return;
    if (i == FLIGHT_CTRL) {
        release_side(NONE);
        if (role == FLIGHT && alive && world) send_json(i,world);
        if (role == GATEWAY) flight_page = false;
    }
    if (i == FLIGHT_VIDEO) memset(last_frame,0,sizeof(last_frame));
    if (alive && (i == AI_VIDEO || i == FLIGHT_VIDEO)) force_keyframe();
    if (role == GATEWAY || !connected(FLIGHT_CTRL)) status();
#endif
}

static void frame(int source, unsigned char *data, size_t n) {
    if (n <= 8) return;
    uint32_t len;
    memcpy(&len,data,4);
    len = ntohl(len);
    if (len > MAX_HEADER || 4 + len >= n) return;
    Json *h = parse(data+4, len);
    int id = number(h,"uav_id");
    size_t size = n-4-len;
    const unsigned char *payload = data + 4 + len;
    if (!h || id<1 || id>3 || number(h,"frame_id") <= 0 || !*strfield(h,"run_id")
        || wide(h,"payload_len") != (int64_t)size || number(h,"width")>1920 || number(h,"height")>1080) {
        json_object_put(h);
        return;
    }
#ifdef WITH_WEB
    if (role == FLIGHT && source == CAMERA) {
        if (!strcmp(strfield(h,"codec"),"jpeg")) {
            size_t out_n = 0;
            unsigned char *out = transcode(h,payload,size,&out_n);
            if (out) { send_packet(FLIGHT_VIDEO,out,out_n); free(out); }
        } else send_packet(FLIGHT_VIDEO,data,n);
    }
    if (role == GATEWAY && source == FLIGHT_VIDEO) {
        int i = id-1, seq = number(h,"frame_id");
        const char *run = strfield(h,"run_id");
        if (number(h,"keyframe") || (seq == last_frame[i]+1 && last_frame[i] && !strcmp(runs[i],run))) {
            last_frame[i] = seq;
            snprintf(runs[i],sizeof(runs[i]),"%s",run);
            record_event(source,data,n);
            web_send(true,data,n);
            send_packet(AI_VIDEO,data,n);
        } else if (last_frame[i]) {
            // One request refreshes all three feeds. Coalesce gaps from the same burst.
            static int64_t next_refresh;
            last_frame[i] = 0;
            int64_t now = mono_ms();
            if (now >= next_refresh) {
                force_keyframe();
                next_refresh = now + 200;
            }
        }
    }
#endif
#ifdef WITH_COMPUTE
    if (role == COMPUTE && source == AI_VIDEO && number(h,"keyframe"))
        sample_frame(h,payload,size);
#endif
    json_object_put(h);
}
void dispatch(int source, void *data, size_t n) {
    if (role == GATEWAY && !replay && (source == FLIGHT_CTRL || source == AI_CTRL))
        record_event(source,data,n);
    if (source == FLIGHT_VIDEO || source == AI_VIDEO || source == CAMERA) {
        frame(source,data,n);
        return;
    }
#ifdef WITH_WEB
    if (source == CONNECT || source == DISCONNECT) {
        bool up = source == CONNECT;
        if (up && *(int*)data) { if (!replay) force_keyframe(); return; }
        if (role == FLIGHT) {
            flight_page = up;
            if (!up) {
                Json *off = json_tokener_parse("{\"type\":\"FLIGHT_OFFLINE\"}");
                send_json(FLIGHT_CTRL,off);
                json_object_put(off);
                release_side(NONE);
            }
        } else if (!up) release_side(REMOTE);
        if (role == GATEWAY || !connected(FLIGHT_CTRL)) status();
        if (role == GATEWAY && up) {
            display(world);
            display(last_cluster);
            display(last_model);
            display(benchmark);
        }
        return;
    }
#endif
    Json *j = parse(data,n);
    if (!j) return;
#ifdef WITH_COMPUTE
    if (role == COMPUTE) compute_event(source,j);
#endif
#ifdef WITH_WEB
    if (role != COMPUTE) relay(source,j);
#endif
    json_object_put(j);
}
void tick(void) {
#ifdef WITH_COMPUTE
    if (role == COMPUTE) { compute_tick(); return; }
#endif
#ifdef WITH_WEB
    if (role == FLIGHT && connected(FLIGHT_CTRL)) return;
    int64_t now = mono_ms();
    bool changed = false;
    if (role == GATEWAY && flight_page && now-last_telemetry > 2500) {
        flight_page = false;
        release_side(NONE);
        changed = true;
    }
    for (int i=0;i<3;i++) {
        // The simulator brakes after 500 ms. Keep the lease through a short Wi-Fi stall.
        if (owners[i].side && now-owners[i].last >= 1800) {
            release(i);
            changed = true;
        }
    }
    if (changed || now-last_status >= 500) status();
#endif
}
