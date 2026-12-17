#include "patrol.h"
#include <arpa/inet.h>
#include <stdio.h>
#include <stdlib.h>

static FILE *file;
static int64_t start;
static uint32_t next[3];
static bool pending;
bool replay;

void record_open(const char *path, bool playback) {
    replay = playback;
    file = fopen(path, replay ? "rb" : "wbx");
    if (!file) { perror(path); exit(1); }
    start = mono_ms();
    char magic[5];
    if (replay) {
        if (fread(magic,1,5,file)!=5 || memcmp(magic,"AGPV2",5)) {
            fprintf(stderr,"Invalid recording\n");
            exit(1);
        }
    } else fwrite("AGPV2",1,5,file);
}
void record_event(int source, const void *data, size_t n) {
    if (!file || replay) return;
    uint32_t hdr[] = {htonl(mono_ms()-start), htonl(source), htonl(n)};
    if (fwrite(hdr,sizeof(hdr),1,file)!=1 || fwrite(data,1,n,file)!=n) {
        perror("recording");
        record_close();
    }
}
static void replay_one(void) {
    if (!pending) {
        if (fread(next,sizeof(next),1,file)!=1) {
            if (ftell(file)<=5) { record_close(); return; }
            fseek(file,5,SEEK_SET);
            start = mono_ms()+500;
#ifdef WITH_WEB
            replay_reset();
#endif
            return;
        }
        pending=true;
    }
    if (mono_ms()-start < ntohl(next[0])) return;
    size_t n=ntohl(next[2]);
    int source=ntohl(next[1]);
    pending=false;
    if (n>MAX_PACKET || !n || !(source==FLIGHT_VIDEO || source==FLIGHT_CTRL || source==AI_CTRL)) {
        fprintf(stderr,"Invalid record\n");
        record_close();
        return;
    }
    void *data=malloc(n);
    if (data && fread(data,1,n,file)==n) dispatch(source,data,n);
    else record_close();
    free(data);
}
void replay_tick(void) {
    // Concurrent video streams plus telemetry can have multiple records due each poll.
    for (int count=0; file && count<32; count++) {
        replay_one();
        if (pending || mono_ms()<start) break;
    }
}
void record_close(void) {
    if (file) fclose(file);
    file=NULL;
}
