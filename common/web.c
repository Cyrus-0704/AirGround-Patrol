#include "patrol.h"
#include <civetweb.h>
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>

static struct mg_context *ctx;
static pthread_mutex_t lock = PTHREAD_MUTEX_INITIALIZER;
static struct mg_connection *client[2];
typedef struct {
    unsigned char *bytes;
    size_t n;
    int opcode;
} Fragments;

static int file_request(struct mg_connection *c, void *unused) {
    (void)unused;
    const char *folder = role == FLIGHT ? "/machine1/" : "/machine3/frontend/";
    const char *path = mg_get_request_info(c)->local_uri;
    if (!strcmp(path, "/")) {
        mg_send_file(c, role == FLIGHT ? "machine1/index.html" : "machine3/frontend/index.html");
    } else if ((!strncmp(path, folder, strlen(folder)) || !strncmp(path, "/assets/", 8))
               && !strstr(path, "..") && !strchr(path,'\\') && !access(path+1,R_OK)) {
        mg_send_file(c, path+1);
    } else mg_send_http_error(c, 404, "Not found");
    return 1;
}

static int accept_ws(const struct mg_connection *c, void *arg) {
    (void)arg;
    const char *origin = mg_get_header(c, "Origin");
    if (!origin) return 0;
    char expected[80];
    int port = role == FLIGHT ? 8081 : 8080;
    snprintf(expected, sizeof(expected), "http://localhost:%d", port);
    if (!strcmp(origin, expected)) return 0;
    snprintf(expected, sizeof(expected), "http://127.0.0.1:%d", port);
    return strcmp(origin, expected) != 0;
}

static void ready_ws(struct mg_connection *c, void *arg) {
    int index = (intptr_t)arg;
    pthread_mutex_lock(&lock);
    if (client[index] && !index) {
        const char replacement[] = "{\"type\":\"SUPERSEDED\"}";
        mg_websocket_write(client[index],1,replacement,sizeof(replacement)-1);
        enqueue(DISCONNECT, NULL, 0);
    }
    client[index] = c;
    pthread_mutex_unlock(&lock);
    enqueue(CONNECT, &index, sizeof(index));
}

static int read_ws(struct mg_connection *c, int bits, char *data, size_t n, void *arg) {
    int index = (intptr_t)arg;
    int op = bits & 15;
    pthread_mutex_lock(&lock);
    bool ok = client[index] == c;
    pthread_mutex_unlock(&lock);
    if (op == 8) return 0;
    // A superseded tab must not reconnect and evict the new active console.
    if (!ok) return 1;
    if (op == 9 || op == 10) return 1;
    Fragments *parts=mg_get_user_connection_data(c);
    size_t cap=index?MAX_PACKET:65536;
    if (n>cap || (op==0 && !parts) || (parts && op!=0)) return 0;
    if (parts || !(bits & 128)) {
        if (!parts) {
            parts=calloc(1,sizeof(*parts));
            if (!parts) return 0;
            parts->opcode=op;
            mg_set_user_connection_data(c,parts);
        }
        if (n > cap-parts->n) return 0;
        unsigned char *buffer=realloc(parts->bytes,parts->n+n+1);
        if (!buffer) return 0;
        parts->bytes=buffer;
        memcpy(buffer+parts->n,data,n);
        parts->n+=n;
        if (!(bits & 128)) return 1;
        data=(char *)buffer;
        n=parts->n;
        op=parts->opcode;
    }
    if (index && role == FLIGHT && op == 2) enqueue(CAMERA,data,n);
    if (!index && op == 1) enqueue(UI,data,n);
    if (parts) {
        free(parts->bytes);
        free(parts);
        mg_set_user_connection_data(c,NULL);
    }
    return 1;
}

static void close_ws(const struct mg_connection *c, void *arg) {
    int index = (intptr_t)arg;
    Fragments *parts=mg_get_user_connection_data(c);
    if (parts) { free(parts->bytes); free(parts); mg_set_user_connection_data(c,NULL); }
    pthread_mutex_lock(&lock);
    if (client[index] == c) {
        client[index] = NULL;
        if (!index) enqueue(DISCONNECT, NULL, 0);
    }
    pthread_mutex_unlock(&lock);
}

void web_send(bool video, const void *data, size_t n) {
    pthread_mutex_lock(&lock);
    if (client[video]) mg_websocket_write(client[video],video ? 2 : 1,data,n);
    pthread_mutex_unlock(&lock);
}
void web_start(void) {
    const char *listen = role == FLIGHT ? "127.0.0.1:8081" : "127.0.0.1:8080";
    const char *opts[] = {"listening_ports",listen,"num_threads","8","request_timeout_ms","2000",
                          "websocket_timeout_ms","3600000","enable_directory_listing","no",
                          "static_file_max_age","0",NULL};
    mg_init_library(0);
    ctx = mg_start(NULL, NULL, opts);
    if (!ctx) { fprintf(stderr, "Cannot start web service %s\n",listen); exit(1); }
    mg_set_request_handler(ctx,"/",file_request,NULL);
    mg_set_websocket_handler(ctx,"/ws",accept_ws,ready_ws,read_ws,close_ws,NULL);
    mg_set_websocket_handler(ctx,"/video",accept_ws,ready_ws,read_ws,close_ws,(void*)1);
    printf("Open http://localhost:%s/\n",listen+10);
}
void web_stop(void) {
    mg_stop(ctx);
    mg_exit_library();
}
