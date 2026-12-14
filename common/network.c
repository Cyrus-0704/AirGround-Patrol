#include "patrol.h"
#include <arpa/inet.h>
#include <errno.h>
#include <fcntl.h>
#include <netinet/tcp.h>
#include <poll.h>
#include <pthread.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/eventfd.h>
#include <sys/socket.h>
#include <time.h>
#include <unistd.h>

typedef struct VideoPacket {
    struct VideoPacket *next;
    size_t size;
    int64_t queued;
    unsigned char bytes[];
} VideoPacket;

typedef struct {
    int fd, listener;
    bool dialing;
    int64_t retry;
    unsigned char *data;
    size_t have, need;
    VideoPacket *first, *last;
    size_t offset, pending;
    unsigned packets;
} Stream;
static Stream streams[CHANNELS];
static volatile sig_atomic_t stop;
static int wake_fd = -1;
static pthread_mutex_t lock = PTHREAD_MUTEX_INITIALIZER;
typedef struct Message {
    struct Message *next;
    int source;
    size_t n;
    unsigned char data[];
} Message;
static Message *head, *tail;
static size_t buffered;
static int64_t time_ms(clockid_t clock) {
    struct timespec t;
    clock_gettime(clock, &t);
    return t.tv_sec * 1000LL + t.tv_nsec / 1000000;
}
int64_t mono_ms(void) { return time_ms(CLOCK_MONOTONIC); }
int64_t wall_ms(void) { return time_ms(CLOCK_REALTIME); }

Json *parse(const void *data, size_t n) {
    struct json_tokener *tok = json_tokener_new_ex(16);
    Json *j = json_tokener_parse_ex(tok, data, (int)n);
    if (!json_object_is_type(j, json_type_object) || json_tokener_get_parse_end(tok) != n) {
        json_object_put(j);
        j = NULL;
    }
    json_tokener_free(tok);
    return j;
}

// CivetWeb workers and the inference worker hand ownership to the network loop.
void enqueue(int source, const void *bytes, size_t n) {
    if (n > MAX_PACKET || stop) return;
    pthread_mutex_lock(&lock);
    if (buffered + n < (source == CAMERA ? 4 : 8) * 1024 * 1024) {
        Message *m = malloc(sizeof(*m) + n);
        if (m) {
            m->source = source;
            m->n = n;
            m->next = NULL;
            if (n) memcpy(m->data, bytes, n);
            if (tail) tail->next = m;
            else head = m;
            tail = m;
            buffered += n;
            eventfd_write(wake_fd, 1);
        }
    }
    pthread_mutex_unlock(&lock);
}

static void drain(void) {
    eventfd_t count;
    eventfd_read(wake_fd, &count);
    pthread_mutex_lock(&lock);
    Message *m = head;
    head = tail = NULL;
    buffered = 0;
    pthread_mutex_unlock(&lock);
    while (m) {
        Message *next = m->next;
        if (!stop) dispatch(m->source, m->data, m->n);
        free(m);
        m = next;
    }
}
static void interrupt(int sig) { (void)sig; stop = 1; }
static bool active(int i) {
    return role == GATEWAY || (role == FLIGHT && i < AI_VIDEO) || (role == COMPUTE && i >= AI_VIDEO);
}
bool connected(int i) { return streams[i].fd >= 0 && !streams[i].dialing; }

static void pop_video(Stream *s) {
    VideoPacket *p = s->first;
    s->first = p->next;
    if (!s->first) s->last = NULL;
    s->offset = 0;
    s->pending -= p->size;
    s->packets--;
    free(p);
}

static void disconnect(int i) {
    Stream *s = &streams[i];
    bool was_up = connected(i);
    if (s->fd >= 0) close(s->fd);
    s->fd = -1;
    s->have = s->need = 0;
    while (s->first) pop_video(s);
    s->retry = mono_ms() + 800;
    if (was_up) network_change(i, false);
    // The compute end only reads video. After a partition its old socket may
    // outlive the gateway's copy, so reconnect it with the control channel.
    if (was_up && role == COMPUTE && i == AI_CTRL && streams[AI_VIDEO].fd >= 0)
        disconnect(AI_VIDEO);
}

static void ready(int i) {
    Stream *s = &streams[i];
    int yes = 1;
    setsockopt(s->fd, IPPROTO_TCP, TCP_NODELAY, &yes, sizeof(yes));
    setsockopt(s->fd, SOL_SOCKET, SO_KEEPALIVE, &yes, sizeof(yes));
    if (i == FLIGHT_VIDEO || i == AI_VIDEO) {
        // Keep unsent video in our expiring queue instead of a large kernel backlog.
        int lowat = 64 * 1024;
        setsockopt(s->fd, IPPROTO_TCP, TCP_NOTSENT_LOWAT, &lowat, sizeof(lowat));
    }
    int timeout = 4000;
    setsockopt(s->fd, IPPROTO_TCP, TCP_USER_TIMEOUT, &timeout, sizeof(timeout));
    s->dialing = false;
    network_change(i, true);
}
static int open_channel(int i, const char *host) {
    struct sockaddr_in addr = {.sin_family = AF_INET, .sin_port = htons(9001+i)};
    if (inet_pton(AF_INET, host, &addr.sin_addr) != 1) {
        fprintf(stderr, "Use an IPv4 address for --host\n");
        return -1;
    }
    int fd = socket(AF_INET, SOCK_STREAM | SOCK_NONBLOCK | SOCK_CLOEXEC, 0);
    if (fd < 0) return -1;
    Stream *s = &streams[i];
    if (role == GATEWAY) {
        int yes = 1;
        setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &yes, sizeof(yes));
        if (bind(fd, (struct sockaddr*)&addr, sizeof(addr)) || listen(fd, 4)) {
            perror("bind/listen");
            close(fd);
            return -1;
        }
        s->listener = fd;
    } else {
        s->fd = fd;
        s->dialing = true;
        s->retry = mono_ms() + 2500;
        if (!connect(fd, (struct sockaddr*)&addr, sizeof(addr))) ready(i);
        else if (errno != EINPROGRESS) disconnect(i);
    }
    return 0;
}

// Once even one byte of a length prefix is on the wire the whole packet must follow.
// Limit each writable turn to one send so control and telemetry stay responsive.
static void flush_video(int i) {
    Stream *s = &streams[i];
    int64_t now = mono_ms();
    while (s->first && !s->offset && now - s->first->queued > 180) pop_video(s);
    VideoPacket *p = s->first;
    if (!p) return;
    ssize_t n = send(s->fd, p->bytes + s->offset, p->size - s->offset, MSG_DONTWAIT | MSG_NOSIGNAL);
    if (n < 0 && (errno == EAGAIN || errno == EWOULDBLOCK || errno == EINTR)) return;
    if (n <= 0) { disconnect(i); return; }
    s->offset += n;
    if (s->offset == p->size) pop_video(s);
}

static void queue_video(int i, const void *bytes, size_t n) {
    Stream *s = &streams[i];
    uint32_t len = htonl(n);
    size_t size = sizeof(len) + n;
    // A single large frame may exceed the byte budget, but cannot grow a backlog.
    if (s->first && (s->packets >= 32 || s->pending + size > 512 * 1024)) return;
    VideoPacket *p = malloc(sizeof(*p) + size);
    if (!p) return;
    p->next = NULL;
    p->size = size;
    p->queued = mono_ms();
    memcpy(p->bytes, &len, sizeof(len));
    memcpy(p->bytes + sizeof(len), bytes, n);
    if (s->last) s->last->next = p;
    else s->first = p;
    s->last = p;
    s->pending += size;
    if (++s->packets == 1) flush_video(i);
}

void send_packet(int i, const void *bytes, size_t n) {
    if (!connected(i) || !n || n > MAX_PACKET) return;
    if (i == FLIGHT_VIDEO || i == AI_VIDEO) {
        queue_video(i, bytes, n);
        return;
    }
    uint32_t len = htonl(n);
    struct iovec vec[2] = {{&len,sizeof(len)}, {(void *)bytes,n}};
    struct msghdr msg = {.msg_iov = vec, .msg_iovlen = 2};
    // Control messages use a separate socket and must not be dropped individually.
    int64_t end = mono_ms()+25;
    while (msg.msg_iovlen) {
        ssize_t sent = sendmsg(streams[i].fd, &msg, MSG_NOSIGNAL);
        if (sent < 0 && errno == EINTR) continue;
        if (sent < 0 && errno == EAGAIN) {
            struct pollfd output={streams[i].fd,POLLOUT,0};
            int remaining=(int)(end-mono_ms());
            if (remaining>0 && poll(&output,1,remaining)>0) continue;
        }
        if (sent<=0) { disconnect(i); return; }
        while (msg.msg_iovlen && (size_t)sent>=msg.msg_iov->iov_len) {
            sent -= msg.msg_iov->iov_len;
            msg.msg_iov++;
            msg.msg_iovlen--;
        }
        if (sent) {
            msg.msg_iov->iov_base = (char *)msg.msg_iov->iov_base + sent;
            msg.msg_iov->iov_len -= sent;
        }
    }
}

void send_json(int channel, Json *j) {
    const char *s = encode(j);
    send_packet(channel, s, strlen(s));
}

static void receive(int i) {
    Stream *s = &streams[i];
    size_t end = s->need ? s->need : 4;
    ssize_t count = recv(s->fd, s->data + s->have, end - s->have, 0);
    if (count <= 0) {
        if (!count || (errno != EAGAIN && errno != EINTR)) disconnect(i);
        return;
    }
    s->have += count;
    if (s->have != end) return;
    if (!s->need) {
        uint32_t len;
        memcpy(&len, s->data, 4);
        s->need = ntohl(len);
        if (s->need == 0 || s->need > MAX_PACKET) disconnect(i);
    } else {
        dispatch(i, s->data, end);
        s->need = 0;
    }
    s->have = 0;
}

int serve(const char *host) {
    struct sigaction sa = {.sa_handler = interrupt};
    sigaction(SIGTERM, &sa, NULL);
    sigaction(SIGINT, &sa, NULL);
    signal(SIGPIPE, SIG_IGN);
    wake_fd = eventfd(0, EFD_NONBLOCK|EFD_CLOEXEC);
    if (wake_fd < 0) return 1;
    for (int i=0; i<CHANNELS; i++) {
        streams[i].fd = streams[i].listener = -1;
    }
#ifdef WITH_COMPUTE
    if (role == COMPUTE) compute_start();
#endif
#ifdef WITH_WEB
    if (role != COMPUTE) web_start();
#endif
    for (int i=0; !replay && i<CHANNELS; i++) {
        if (!active(i)) continue;
        streams[i].data = malloc(MAX_PACKET);
        if (!streams[i].data || open_channel(i, host)) return 1;
    }
    while (!stop) {
        struct pollfd fds[CHANNELS*2+2];
        for (int i=0; i<CHANNELS; i++) {
            Stream *s = &streams[i];
            if (!replay && active(i) && role != GATEWAY && mono_ms() >= s->retry) {
                if (s->dialing && s->fd >= 0) disconnect(i);
                if (s->fd < 0) open_channel(i, host);
            }
            fds[i] = (struct pollfd){s->fd, s->dialing ? POLLOUT : POLLIN, 0};
            if (s->first) fds[i].events |= POLLOUT;
            fds[CHANNELS+i] = (struct pollfd){s->listener, POLLIN, 0};
        }
        fds[8] = (struct pollfd){wake_fd, POLLIN, 0};
        fds[9] = (struct pollfd){-1, POLLIN, 0};
#ifdef WITH_COMPUTE
        fds[9].fd = sim_socket;
#endif
        if (poll(fds, 10, 10) < 0 && errno != EINTR) { perror("poll"); break; }
        for (int i=0; i<CHANNELS; i++) {
            Stream *s = &streams[i];
            if (fds[i].revents && s->fd >= 0) {
                if (s->dialing) {
                    int err = 0;
                    socklen_t len = sizeof(err);
                    if (getsockopt(s->fd, SOL_SOCKET, SO_ERROR, &err, &len) || err) disconnect(i);
                    else ready(i);
                } else {
                    if (fds[i].revents & (POLLIN | POLLERR | POLLHUP | POLLNVAL)) receive(i);
                    if (s->first && (fds[i].revents & POLLOUT)) flush_video(i);
                }
            }
            if (fds[CHANNELS+i].revents & POLLIN) {
                int client = accept4(s->listener, NULL, NULL, SOCK_NONBLOCK|SOCK_CLOEXEC);
                if (client >= 0) {
                    disconnect(i);
                    s->fd = client;
                    ready(i);
                }
            }
        }
        if (fds[8].revents & POLLIN) drain();
        if (fds[9].revents) {
            char buf[65536];
            ssize_t n = recv(fds[9].fd, buf, sizeof(buf), 0);
            if (n > 0) dispatch(SIMULATOR, buf, n);
            else if (!n) { fprintf(stderr,"simulator exited\n"); stop = 1; }
        }
        if (replay) replay_tick();
        tick();
    }
    halt();
    return 0;
}

void halt(void) {
    stop = 1;
#ifdef WITH_COMPUTE
    if (role == COMPUTE) compute_stop();
#endif
#ifdef WITH_WEB
    if (role != COMPUTE) web_stop();
#endif
    record_close();
    for (int i=0; i<CHANNELS; i++) {
        if (streams[i].fd >= 0) close(streams[i].fd);
        if (streams[i].listener >= 0) close(streams[i].listener);
        while (streams[i].first) pop_video(&streams[i]);
        free(streams[i].data);
    }
    drain();
    close(wake_fd);
}
