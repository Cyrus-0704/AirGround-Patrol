#include "patrol.h"
#include "gpu_simulator/sim.h"
#include "inference/client.h"
#include <libavcodec/avcodec.h>
#include <libavutil/base64.h>
#include <libswscale/swscale.h>
#include <errno.h>
#include <math.h>
#include <pthread.h>
#include <signal.h>
#include <stdatomic.h>
#include <stdlib.h>
#include <stdio.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <unistd.h>

int sim_socket = -1;
static pid_t simulator;
static char mode[16]="SHADOW", policy[40]="round_robin";
static int64_t next_sample[FLEET_SIZE], last_seen[FLEET_SIZE], last_report, urgent_until[FLEET_SIZE];
static int successes,failed,skipped,latency[128],total_gpu=10000,running_gpu,failed_gpu;
static double estimate_ms=1000;
static pthread_t monitor;
static atomic_bool exiting;
static atomic_int vram=-1, utilization=-1;
static long long latency_sum;
static int filtered,forwarded,fallback,direct;

static void *read_gpu(void *unused) {
    (void)unused;
    while (!exiting) {
        FILE *p=popen("nvidia-smi -i 0 --query-gpu=memory.used,utilization.gpu --format=csv,noheader,nounits 2>/dev/null","r");
        int used=-1,pct=-1;
        if (p) {
            if (fscanf(p,"%d, %d",&used,&pct)!=2) pct=-1;
            pclose(p);
        }
        vram=used;
        utilization=pct;
        for (int i=0;!exiting && i<20;i++) usleep(100000);
    }
    return NULL;
}

// Each sample starts at an independent Annex-B IDR with in-band SPS and PPS.
// Decoding selected keyframes keeps the CPU free for scheduling and avoids stale images.
static char *jpeg_base64(const unsigned char *data,size_t size,int width,int height) {
    AVCodecContext *dec=avcodec_alloc_context3(avcodec_find_decoder(AV_CODEC_ID_H264));
    AVCodecContext *enc=avcodec_alloc_context3(avcodec_find_encoder(AV_CODEC_ID_MJPEG));
    AVFrame *src=av_frame_alloc(), *dst=av_frame_alloc();
    AVPacket *packet=av_packet_alloc();
    struct SwsContext *sws=NULL;
    char *image=NULL;
    if (!dec || !enc || !src || !dst || !packet) goto done;
    dec->thread_count=1;
    dec->max_pixels=1920*1088;
    if (avcodec_open2(dec,dec->codec,NULL)<0 || av_new_packet(packet,(int)size)<0) goto done;
    memcpy(packet->data,data,size);
    if (avcodec_send_packet(dec,packet)<0) goto done;
    av_packet_unref(packet);
    avcodec_send_packet(dec,NULL);
    if (avcodec_receive_frame(dec,src)<0 || src->width!=width || src->height!=height) goto done;
    int w=width>640 ? 640 : width;
    int h=(height*w/width) & ~1;
    enc->time_base=(AVRational){1,1};
    enc->width=dst->width=w;
    enc->height=dst->height=h;
    enc->pix_fmt=dst->format=AV_PIX_FMT_YUVJ420P;
    enc->thread_count=1;
    if (avcodec_open2(enc,enc->codec,NULL)<0 || av_frame_get_buffer(dst,32)<0) goto done;
    sws=sws_getContext(width,height,src->format,w,h,dst->format,SWS_BILINEAR,NULL,NULL,NULL);
    if (!sws || sws_scale(sws,(const uint8_t *const *)src->data,src->linesize,0,height,
                           dst->data,dst->linesize)!=h) goto done;
    if (avcodec_send_frame(enc,dst)<0 || avcodec_receive_packet(enc,packet)<0) goto done;
    size_t cap=AV_BASE64_SIZE(packet->size);
    image=malloc(cap);
    if (image && !av_base64_encode(image,cap,packet->data,packet->size)) {
        free(image);
        image=NULL;
    }
done:
    sws_freeContext(sws);
    av_packet_free(&packet);
    av_frame_free(&src);
    av_frame_free(&dst);
    avcodec_free_context(&dec);
    avcodec_free_context(&enc);
    return image;
}
static void send_sim(Json *j) {
    const char *msg=encode(j);
    if (send(sim_socket,msg,strlen(msg),MSG_DONTWAIT|MSG_NOSIGNAL)<0) {
        Json *notice=json_tokener_parse("{\"type\":\"NOTICE\",\"message\":\"仿真进程繁忙，请重试\"}");
        send_json(AI_CTRL,notice);
        json_object_put(notice);
    }
}

void sample_frame(Json *header,const unsigned char *payload,size_t n) {
    int id=number(header,"uav_id"), i=id-1;
    int64_t now=mono_ms();
    last_seen[i]=now;
    // Drive the virtual source pool directly from arriving IDRs, even when
    // YOLO later saves the real visual-language model a call.
    static int64_t sample_clock[FLEET_SIZE];
    if (!strcmp(mode,"SHADOW") && now-sample_clock[i]>=900) {
        Json *frame=json_object_new_object();
        setstr(frame,"type","SHADOW_FRAME");
        setnum(frame,"id",id);
        setnum(frame,"bytes",n);
        send_sim(frame);
        json_object_put(frame);
        sample_clock[i]=now;
    }
    bool manual=number(header,"capture")!=0;
    bool simulation=!strcmp(mode,"SIMULATION");
    if (!manual && (simulation || number(header,"parked") || now<next_sample[i])) return;
    char task_id[128];
    snprintf(task_id,sizeof(task_id),"%.64s-U%d-F%d",strfield(header,"run_id"),id,number(header,"frame_id"));
    setstr(header,"type","AI");
    setnum(header,"id",id);
    setstr(header,"task_id",task_id);
    setstr(header,"source","H264_IDR");
    setstr(header,"model",model_name());
    setstr(header,"mode",mode);
    json_object_object_add(header,"manual",json_object_new_boolean(manual));
    json_object_object_add(header,"capture",json_object_new_boolean(manual));
    if (simulation) {
        model_progress(header,"skipped","纯仿真模式，请切回影子调度或真实推理后分析");
        return;
    }
    model_progress(header,"sampled",NULL);
    bool urgent=now<urgent_until[i];
    int interval=fmax(5000.0,ceil(FLEET_SIZE*estimate_ms/(700*model_limit()))*1000);
    if (urgent && !model_pending()) interval/=2;
    next_sample[i]=now+interval;
    int w=number(header,"width"), h=number(header,"height");
    if (w<16 || h<16 || w>1920 || h>1080) {
        model_progress(header,"failed","关键帧尺寸无效");
        next_sample[i]=now;
        return;
    }
    char *b64=jpeg_base64(payload,n,w,h);
    if (!b64) {
        fprintf(stderr,"UAV-%02d keyframe %d failed to decode\n",id,number(header,"frame_id"));
        model_progress(header,"failed","关键帧解码失败，等待下一帧");
        next_sample[i]=now;
        return;
    }
    // Detach metadata before adding the JPEG so the network and inference
    // threads share neither json-c references nor a second copy of the image.
    Json *task=NULL;
    if (json_object_deep_copy(header,&task,NULL)!=0) {
        model_progress(header,"failed","无法复制关键帧信息");
        free(b64);
        return;
    }
    int priority=manual?0:urgent?1:3;
    setstr(task,"image",b64);
    free(b64);
    model_submit(task,priority);
}

// Keep recent sightings on the network thread. The first frame owns the
// photograph and the text, even when a second camera observes the same event.
typedef struct {
    char run[80],event[24],task[128];
    int64_t last;
    int epoch;
    double x,z;
} Incident;
static Incident recent[128];
static unsigned next_incident;

static bool alert_location(Json *frame,double *x,double *z,bool *located) {
    Json *point=json_object_object_get(frame,"contact");
    *located=json_object_is_type(point,json_type_array) && json_object_array_length(point)==2;
    if (!*located) point=json_object_object_get(frame,"position");
    if (!json_object_is_type(point,json_type_array) || json_object_array_length(point)<(*located?2u:3u))
        return false;
    Json *a=json_object_array_get_idx(point,0), *b=json_object_array_get_idx(point,*located?1:2);
    if (!(json_object_is_type(a,json_type_double)||json_object_is_type(a,json_type_int)) ||
        !(json_object_is_type(b,json_type_double)||json_object_is_type(b,json_type_int))) return false;
    *x=json_object_get_double(a);
    *z=json_object_get_double(b);
    return isfinite(*x) && isfinite(*z) && fabs(*x)<100000 && fabs(*z)<100000;
}

static void report_incident(Json *j) {
    const char *event=strfield(j,"event"),*run=strfield(j,"run_id");
    if (!strcmp(event,"unknown") || !strcmp(strfield(j,"priority"),"P3") ||
        !strcmp(mode,"SIMULATION") || !*strfield(j,"image") || !*run) return;
    bool sighting;
    double x,z;
    if (!alert_location(j,&x,&z,&sighting)) return;
    int64_t now=mono_ms();
    int fire=(!strcmp(event,"fire") || !strcmp(event,"both")) ? number(j,"fire_epoch") : 0;
    const char *kind=fire?"fire":event;
    Incident *match=NULL;
    double nearest=85;
    for (size_t i=0;i<sizeof recent/sizeof *recent;i++) {
        Incident *r=&recent[i];
        if (strcmp(r->run,run) || strcmp(r->event,kind)) continue;
        double d=hypot(r->x-x,r->z-z);
        // Cooling smoke can still look like a flame to the verifier. A new
        // positive epoch always gets a fresh incident, regardless of proximity.
        if (r->epoch!=fire && (fire || !sighting || d>=nearest || now-r->last>=75000)) continue;
        if (fire || (now-r->last<75000 && d<nearest)) {match=r;nearest=d;}
    }
    bool first=match==NULL;
    if (first) {
        match=&recent[next_incident++ % (sizeof recent/sizeof *recent)];
        snprintf(match->run,sizeof match->run,"%s",run);
        snprintf(match->event,sizeof match->event,"%s",kind);
        snprintf(match->task,sizeof match->task,"%s",strfield(j,"task_id"));
        match->epoch=fire;
    }
    match->last=now;
    match->x=x;
    match->z=z;
    setstr(j,"incident_id",match->task);
    setstr(j,"location_source",sighting?"sighting":"camera");
    Json *position=json_object_new_array();
    json_object_array_add(position,json_object_new_double(x));
    json_object_array_add(position,json_object_new_double(z));
    json_object_object_add(j,"incident_point",position);
    // Local tangent-plane approximation. (0,0) is a fictional origin, not live GNSS.
    json_object_object_add(j,"latitude",json_object_new_double(30.6-z/111320.0));
    json_object_object_add(j,"longitude",json_object_new_double(104.0+x/(111320.0*cos(30.6*M_PI/180))));
    if (first) model_describe(j);
}

void compute_event(int source, Json *j) {
    if (source==AI_CTRL) {
        if (is(j,"SIM")) send_sim(j);
        return;
    }
    if (source==SIMULATOR && is(j,"CLUSTER")) {
        if (strcmp(mode,"SIMULATION") && !strcmp(strfield(j,"mode"),"SIMULATION"))
            model_skip_queued();
        snprintf(mode,sizeof(mode),"%s",strfield(j,"mode"));
        snprintf(policy,sizeof(policy),"%s",strfield(j,"scheduler"));
        total_gpu=number(j,"total");
        failed_gpu=number(j,"failed");
        running_gpu=number(j,"running");
    }
    if (source==RESULT && is(j,"AI_PROGRESS")) {
        const char *stage=strfield(j,"stage");
        if (!strcmp(stage,"skipped")) ++skipped;
        if (!strcmp(stage,"inferencing")) {
            const char *route=strfield(j,"route");
            if (!strcmp(route,"manual")) ++direct;
            else if (!strcmp(route,"candidate")) ++forwarded;
            else ++fallback;
            // Only requests actually admitted to Qwen consume simulated inference capacity.
            if (!strcmp(mode,"SHADOW") && !strcmp(strfield(j,"mode"),"SHADOW")) {
                Json *shadow=json_object_new_object();
                setstr(shadow,"type","SHADOW_TASK");
                setstr(shadow,"task_id",strfield(j,"task_id"));
                int i=number(j,"id")-1;
                setnum(shadow,"priority",number(j,"manual")?0:mono_ms()<urgent_until[i]?1:3);
                setnum(shadow,"ms",fmax(1,round(estimate_ms)));
                setnum(shadow,"bytes",number(j,"bytes"));
                send_sim(shadow);
                json_object_put(shadow);
            }
        }
    }
    if (source==RESULT && is(j,"AI")) {
        int i=number(j,"id")-1;
        int ms=number(j,"ms");
        if (!strcmp(strfield(j,"route"),"filtered")) ++filtered;
        else if (!*strfield(j,"error")) {
            report_incident(j);
            latency[successes++ % 128]=ms;
            latency_sum+=ms;
            estimate_ms=successes==1 ? ms : 0.8*estimate_ms+0.2*ms;
            if (i>=0 && i<FLEET_SIZE && (!strcmp(strfield(j,"priority"),"P0") || !strcmp(strfield(j,"priority"),"P1"))) {
                urgent_until[i]=mono_ms()+15000;
                next_sample[i]=mono_ms()+fmax(2000,2*estimate_ms);
            }
        } else ++failed;
        printf("[AI] %s %s %d ms %s\n",strfield(j,"task_id"),strfield(j,"event"),ms,strfield(j,"error"));
    }
    send_json(AI_CTRL,j);
}

static int compare_latency(const void *a,const void *b) {
    int x=*(const int *)a,y=*(const int *)b;
    return (x>y)-(x<y);
}
void compute_tick(void) {
    int64_t now=mono_ms();
    if (now-last_report<1000) return;
    last_report=now;
    int streams=0;
    for (int i=0;i<FLEET_SIZE;i++) if (now-last_seen[i]<6000 && last_seen[i]) streams++;
    Json *stats=json_object_new_object();
    setstr(stats,"type","MODEL");
    model_stats(stats);
    setstr(stats,"mode",mode);
    bool enabled=strcmp(mode,"SIMULATION")!=0;
    json_object_object_add(stats,"enabled",json_object_new_boolean(enabled));
    if (enabled) {
        Json *remaining=json_object_new_array();
        for (int i=0;i<FLEET_SIZE;i++)
            json_object_array_add(remaining,json_object_new_int64(next_sample[i]>now ? next_sample[i]-now : 0));
        json_object_object_add(stats,"next_sample_ms",remaining);
    }
    setnum(stats,"skipped",skipped);
    setnum(stats,"screened",filtered+forwarded);
    setnum(stats,"filtered",filtered);
    setnum(stats,"forwarded",forwarded);
    setnum(stats,"fallback",fallback);
    setnum(stats,"direct",direct);
    setnum(stats,"success",successes);
    setnum(stats,"failed",failed);
    setnum(stats,"streams",streams);
    if (vram>=0) setnum(stats,"vram_mb",vram);
    if (utilization>=0) setnum(stats,"gpu_pct",utilization);
    if (successes) {
        int sorted[128], count=successes<128?successes:128;
        memcpy(sorted,latency,sizeof(latency));
        qsort(sorted,count,sizeof(int),compare_latency);
        setnum(stats,"p95_ms",sorted[(count*95+99)/100-1]);
        setnum(stats,"mean_ms",latency_sum/successes);
    }
    send_json(AI_CTRL,stats);
    printf("[COMPUTE] %s  GPU %d MiB %d%%  streams %d/%d  YOLO skipped %d  Qwen %d  queue %d  OK %d failed %d  "
           "| %s %s running %d idle %d offline %d\n",number(stats,"online")?"ONLINE":"OFFLINE",
           vram,utilization,streams,FLEET_SIZE,filtered,forwarded+fallback+direct,model_pending(),successes,failed,mode,policy,
           running_gpu,total_gpu-running_gpu-failed_gpu,failed_gpu);
    json_object_put(stats);
    static struct stat previous;
    static int64_t sent;
    struct stat current;
    if (connected(AI_CTRL) && !stat("results/benchmark.json",&current) &&
        (previous.st_mtime!=current.st_mtime || now-sent>10000) && current.st_size<64000) {
        Json *report=json_object_from_file("results/benchmark.json");
        if (report && is(report,"BENCH_AI")) {
            const char *sources[]={"results/scenarios.json","results/batches.json","results/holdout.json"};
            const char *labels[]={"scenarios","batching","holdout"};
            for (size_t i=0;i<sizeof sources/sizeof *sources;i++) {
                struct stat info;
                if (stat(sources[i],&info) || info.st_size>64000) continue;
                Json *data=json_object_from_file(sources[i]);
                if (data) json_object_object_add(report,labels[i],data);
            }
            send_json(AI_CTRL,report);
            previous=current;
            sent=now;
        }
        json_object_put(report);
    }
}

void compute_start(void) {
    av_log_set_level(AV_LOG_ERROR);
    int pair[2];
    if (socketpair(AF_UNIX,SOCK_SEQPACKET|SOCK_CLOEXEC,0,pair)) { perror("socketpair"); exit(1); }
    simulator=fork();
    if (simulator<0) { perror("fork"); exit(1); }
    if (!simulator) {
        close(pair[0]);
        signal(SIGTERM,SIG_DFL);
        signal(SIGINT,SIG_DFL);
        _exit(sim_main(pair[1]));
    }
    close(pair[1]);
    sim_socket=pair[0];
    model_start();
    for (int i=0;i<FLEET_SIZE;i++) next_sample[i]=mono_ms()+i*5000/FLEET_SIZE;
    if (pthread_create(&monitor,NULL,read_gpu,NULL)) { perror("monitor"); exit(1); }
}
void compute_stop(void) {
    exiting=true;
    close(sim_socket);
    kill(simulator,SIGTERM);
    waitpid(simulator,NULL,0);
    model_stop();
    pthread_join(monitor,NULL);
}
