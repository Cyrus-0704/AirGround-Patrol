#include "client.h"
#include <curl/curl.h>
#include <stdio.h>
#include <pthread.h>
#include <stdlib.h>
#include <errno.h>
#include <limits.h>
#include <stdatomic.h>

typedef struct Task {
    struct Task *next;
    Json *frame;
    int priority;
    int64_t queued;
} Task;

static pthread_t workers[3];
static int limit=3;
static pthread_cond_t available = PTHREAD_COND_INITIALIZER;
static pthread_mutex_t mutex = PTHREAD_MUTEX_INITIALIZER;
static Task *head;
static int pending;
static atomic_bool stopping;
enum Service { PROBING, ONLINE, OFFLINE };
static atomic_int service;
static atomic_int busy;

static const char *model;
static const char *endpoint;
typedef struct {
    const char *name;
    char *prompt;
    char *format;
} Mission;
static Mission missions[]={{.name="forest"},{.name="power"},{.name="slide"}};

static const Mission *mission_for(Json *task) {
    const char *name=strfield(task,"mission");
    for (int i=0;i<3;i++) if (!strcmp(missions[i].name,name)) return &missions[i];
    return &missions[0];
}
static void load_missions(void) {
    Json *settings=json_object_from_file("configs/inspection.json");
    Json *response=json_object_from_file("configs/response.json");
    for (int i=0;i<3;i++) {
        Json *format=NULL;
        if (!response || json_object_deep_copy(response,&format,NULL)!=0) exit(1);
        Json *schema=json_object_object_get(json_object_object_get(format,"json_schema"),"schema");
        Json *properties=json_object_object_get(schema,"properties");
        Json *event=json_object_object_get(properties,"event");
        Json *config=json_object_object_get(settings,missions[i].name);
        Json *events=json_object_object_get(config,"events");
        if (!event || !json_object_is_type(events,json_type_array) || !*strfield(config,"prompt")) {
            fprintf(stderr,"Check configs/inspection.json and configs/response.json\n");
            exit(1);
        }
        json_object_object_add(event,"enum",json_object_get(events));
        if (number(config,"describe_first")) {
            // Here the observation is generated before the class. Do not constrain
            // its language: that would also change the evidence used to classify.
            json_object_object_del(json_object_object_get(properties,"evidence"),"pattern");
            json_object_get(event);
            json_object_object_del(properties,"event");
            json_object_object_add(properties,"event",event);
        }
        missions[i].format=strdup(encode(format));
        json_object_put(format);
        missions[i].prompt=strdup(strfield(config,"prompt"));
        if (!missions[i].format || !missions[i].prompt) exit(1);
    }
    json_object_put(response);
    json_object_put(settings);
}

typedef struct {
    char text[32769];
    size_t length;
} Response;

static size_t append_response(char *data,size_t size,size_t count,void *arg) {
    Response *out = arg;
    size_t n = size*count;
    if (n >= sizeof(out->text)-out->length) return 0;
    memcpy(out->text+out->length,data,n);
    out->length+=n;
    out->text[out->length]=0;
    return n;
}

static int progress(void *arg,curl_off_t total,curl_off_t now,curl_off_t upload,curl_off_t sent) {
    (void)arg; (void)total; (void)now; (void)upload; (void)sent;
    return stopping;
}

static void emit(Json *j) {
    const char *s=encode(j);
    enqueue(RESULT,s,strlen(s));
}

const char *model_name(void) { return model; }

// Serialize just the identity and stage on the thread that owns the frame.
// enqueue copies bytes, so neither json-c references nor JPEGs cross threads here.
void model_progress(Json *frame,const char *stage,const char *reason) {
    static const char *const fields[] = {
        "task_id","run_id","id","uav_id","frame_id","timestamp","mission","model",
        "mode","source","manual","capture","wait_ms","ms","event","http_status"
    };
    Json *msg=json_object_new_object();
    setstr(msg,"type","AI_PROGRESS");
    setstr(msg,"stage",stage);
    setnum(msg,"at",wall_ms());
    if (reason && *reason) setstr(msg,"reason",reason);
    for (size_t i=0;i<sizeof fields/sizeof fields[0];i++) {
        Json *value=json_object_object_get(frame,fields[i]);
        if (value) json_object_object_add(msg,fields[i],json_object_get(value));
    }
    emit(msg);
    json_object_put(msg);
}

static void finish(Json *frame) {
    const char *error=strfield(frame,"error");
    model_progress(frame,*error?"failed":"completed",error);
    emit(frame);
}

static void fail(Json *j,const char *error) {
    setstr(j,"event","unknown");
    setstr(j,"evidence","未获得有效识别结果");
    setstr(j,"error",error);
    setstr(j,"confidence","unknown");
    setstr(j,"priority","P2");
    json_object_object_add(j,"review",json_object_new_boolean(true));
}

static Json *make_request(Json *task) {
    Json *req=json_tokener_parse("{\"temperature\":0,\"max_tokens\":256,"
        "\"chat_template_kwargs\":{\"enable_thinking\":false},"
        "\"messages\":[{\"role\":\"user\",\"content\":[{\"type\":\"image_url\"},{\"type\":\"text\"}]}]}");
    Json *messages=json_object_object_get(req,"messages");
    Json *content=json_object_object_get(json_object_array_get_idx(messages,0),"content");
    Json *image=json_object_new_object();
    char *url = NULL;
    if (asprintf(&url,"data:image/jpeg;base64,%s",strfield(task,"image"))<0) {
        json_object_put(req);
        json_object_put(image);
        return NULL;
    }
    setstr(image,"url",url);
    free(url);
    json_object_object_add(json_object_array_get_idx(content,0),"image_url",image);
    const Mission *mission=mission_for(task);
    setstr(json_object_array_get_idx(content,1),"text",mission->prompt);
    json_object_object_add(req,"response_format",json_tokener_parse(mission->format));
    setstr(req,"model",model);
    return req;
}

// Only accept a model-provided event and visual evidence. Workflow fields follow a fixed policy.
static bool parse_reply(Json *task,Response *response) {
    Json *root=json_tokener_parse(response->text);
    Json *choices=json_object_object_get(root,"choices");
    Json *choice=json_object_is_type(choices,json_type_array)?json_object_array_get_idx(choices,0):NULL;
    const char *answer=strfield(json_object_object_get(choice,"message"),"content");
    const char *first=strchr(answer,'{'), *last=strrchr(answer,'}');
    Json *result=first && last && last>first ? parse(first,last-first+1) : NULL;
    const char *event=strfield(result,"event"), *evidence=strfield(result,"evidence");
    const char *priority=NULL;
    const char *mission=strfield(task,"mission");
    if (!strcmp(mission,"power")) {
        if (!strcmp(event,"tilted")) { event="tower"; priority="P1"; }
        else if (!strcmp(event,"upright")) event="normal";
        else if (!strcmp(event,"not_visible")) event="unknown";
    } else if (!strcmp(mission,"slide")) {
        if (!strcmp(event,"landslide")) { event="debris"; priority="P1"; }
    } else if (!strcmp(event,"fire") || !strcmp(event,"both")) priority="P0";
    else if (!strcmp(event,"smoke")) priority="P1";
    if (!strcmp(event,"unknown")) priority="P2";
    else if (!strcmp(event,"normal") || !strcmp(event,"fog")) priority="P3";
    bool valid=priority && *evidence && json_object_is_type(json_object_object_get(result,"evidence"),json_type_string);
    if (valid) {
        if (*strfield(root,"model")) setstr(task,"model",strfield(root,"model"));
        setstr(task,"observed",strfield(result,"event"));
        setstr(task,"event",event);
        setstr(task,"evidence",evidence);
        setstr(task,"priority",priority);
        const char *confidence=strfield(result,"confidence");
        setstr(task,"confidence",*confidence?confidence:"unknown");
        json_object_object_add(task,"review",json_object_new_boolean(strcmp(priority,"P3")!=0));
    }
    json_object_put(result);
    json_object_put(root);
    return valid;
}

static void infer(CURL *curl,Json *task) {
    Json *request=make_request(task);
    if (!request) { fail(task,"请求创建失败"); return; }
    Response out={0};
    const char *body=encode(request);
    curl_easy_setopt(curl,CURLOPT_URL,endpoint);
    curl_easy_setopt(curl,CURLOPT_POSTFIELDS,body);
    curl_easy_setopt(curl,CURLOPT_WRITEDATA,&out);
    curl_easy_setopt(curl,CURLOPT_TIMEOUT_MS,30000L);
    model_progress(task,"inferencing",NULL);
    int64_t started=mono_ms();
    long status=0;
    CURLcode rc=CURLE_OK;
    for (int attempt=0;attempt<2 && !stopping;attempt++) {
        out.length=0;
        out.text[0]=0;
        rc=curl_easy_perform(curl);
        curl_easy_getinfo(curl,CURLINFO_RESPONSE_CODE,&status);
        if (rc==CURLE_OK && status<500) break;
        if (rc==CURLE_OPERATION_TIMEDOUT) break;
    }
    setnum(task,"ms",mono_ms()-started);
    setnum(task,"http_status",status);
    setstr(task,"prompt",mission_for(task)->prompt);
    service=rc==CURLE_OK && status==200 ? ONLINE : OFFLINE;
    if (rc==CURLE_COULDNT_CONNECT) fail(task,"无法连接 2 号机的视觉模型服务");
    else if (rc==CURLE_OPERATION_TIMEDOUT) fail(task,"视觉模型请求超时");
    else if (rc!=CURLE_OK) fail(task,curl_easy_strerror(rc));
    else if (status!=200) {
        char error[96];
        snprintf(error,sizeof error,"模型服务返回 HTTP %ld",status);
        fail(task,error);
    }
    else if (!parse_reply(task,&out)) fail(task,"模型输出字段不完整");
    json_object_put(request);
}

static void health(CURL *curl) {
    Response out={0};
    char url[512];
    const char *suffix=strstr(endpoint,"/v1/chat/completions");
    if (!suffix || suffix-endpoint>480) return;
    snprintf(url,sizeof(url),"%.*s/health",(int)(suffix-endpoint),endpoint);
    curl_easy_setopt(curl,CURLOPT_URL,url);
    curl_easy_setopt(curl,CURLOPT_HTTPGET,1L);
    curl_easy_setopt(curl,CURLOPT_WRITEDATA,&out);
    curl_easy_setopt(curl,CURLOPT_TIMEOUT_MS,1500L);
    long code=0;
    CURLcode rc=curl_easy_perform(curl);
    curl_easy_getinfo(curl,CURLINFO_RESPONSE_CODE,&code);
    service=rc==CURLE_OK && code==200 ? ONLINE : OFFLINE;
}

static void *inference_loop(void *unused) {
    (void)unused;
    CURL *curl=curl_easy_init();
    struct curl_slist *headers=curl_slist_append(NULL,"Content-Type: application/json");
    headers=curl_slist_append(headers,"Expect:");
    if (!curl || !headers) { fprintf(stderr,"curl init failed\n"); exit(1); }
    curl_easy_setopt(curl,CURLOPT_NOSIGNAL,1L);
    curl_easy_setopt(curl,CURLOPT_PROXY,"");
    curl_easy_setopt(curl,CURLOPT_CONNECTTIMEOUT_MS,1000L);
    curl_easy_setopt(curl,CURLOPT_HTTPHEADER,headers);
    curl_easy_setopt(curl,CURLOPT_WRITEFUNCTION,append_response);
    curl_easy_setopt(curl,CURLOPT_XFERINFOFUNCTION,progress);
    curl_easy_setopt(curl,CURLOPT_NOPROGRESS,0L);
    health(curl);
    while (!stopping) {
        pthread_mutex_lock(&mutex);
        if (!head && !stopping) {
            struct timespec end;
            clock_gettime(CLOCK_REALTIME,&end);
            end.tv_sec+=5;
            pthread_cond_timedwait(&available,&mutex,&end);
        }
        Task *t=head;
        if (t) { head=t->next; --pending; ++busy; }
        pthread_mutex_unlock(&mutex);
        if (!t) {
            if (!stopping) health(curl);
            continue;
        }
        setnum(t->frame,"wait_ms",mono_ms()-t->queued);
        if (mono_ms()-t->queued > 30000) fail(t->frame,"任务排队超时");
        else infer(curl,t->frame);
        --busy;
        finish(t->frame);
        json_object_put(t->frame);
        free(t);
    }
    curl_slist_free_all(headers);
    curl_easy_cleanup(curl);
    return NULL;
}

static void skip(Task *t,const char *reason) {
    model_progress(t->frame,"skipped",reason);
    json_object_put(t->frame);
    free(t);
}

void model_skip_queued(void) {
    pthread_mutex_lock(&mutex);
    Task *list=head;
    head=NULL;
    pending=0;
    pthread_mutex_unlock(&mutex);
    while (list) {
        Task *next=list->next;
        skip(list,"切换到纯仿真，未发送模型请求");
        list=next;
    }
}

void model_submit(Json *task,int priority) {
    Task *t=calloc(1,sizeof(*t));
    if (!t) {
        model_progress(task,"failed","无法分配任务内存");
        json_object_put(task);
        return;
    }
    t->frame=task;
    t->priority=priority;
    t->queued=mono_ms();
    Task *replaced=NULL;
    pthread_mutex_lock(&mutex);
    // Coalesce periodic samples, never discard an explicit operator request silently.
    if (priority>0) {
        for (Task **pos=&head;*pos;pos=&(*pos)->next) {
            Task *old=*pos;
            if (old->priority>0 && number(old->frame,"id")==number(task,"id")) {
                *pos=old->next;
                replaced=old;
                --pending;
                break;
            }
        }
    }
    if (pending >= 12) {
        pthread_mutex_unlock(&mutex);
        fail(task,"推理队列已满");
        finish(task);
        json_object_put(task);
        free(t);
        return;
    }
    Task **pos=&head;
    while (*pos && (*pos)->priority<=priority) pos=&(*pos)->next;
    t->next=*pos;
    *pos=t;
    ++pending;
    // Stage must enter the local FIFO before a worker can take the task.
    model_progress(task,"queued",NULL);
    pthread_cond_signal(&available);
    pthread_mutex_unlock(&mutex);
    if (replaced) skip(replaced,"同一无人机已有更新的巡检帧");
}

int model_limit(void) { return limit; }
int model_pending(void) {
    pthread_mutex_lock(&mutex);
    int n=pending;
    pthread_mutex_unlock(&mutex);
    return n+busy;
}
void model_stats(Json *j) {
    int state=service;
    json_object_object_add(j,"online",json_object_new_boolean(state==ONLINE));
    setstr(j,"service",state==PROBING?"probing":state==ONLINE?"online":"offline");
    setstr(j,"model",model);
    pthread_mutex_lock(&mutex);
    int waiting=pending, inflight=busy;
    pthread_mutex_unlock(&mutex);
    setnum(j,"pending",waiting+inflight);
    setnum(j,"queued",waiting);
    setnum(j,"inflight",inflight);
    setnum(j,"limit",limit);
}
void model_start(void) {
    model=getenv("PATROL_MODEL");
    if (!model) model="Qwen/Qwen3.5-0.8B";
    endpoint=getenv("PATROL_API");
    if (!endpoint) endpoint="http://127.0.0.1:8000/v1/chat/completions";
    load_missions();
    const char *setting=getenv("PATROL_INFLIGHT");
    if (setting) {
        if (strlen(setting)!=1 || *setting<'1' || *setting>'3') {
            fprintf(stderr,"PATROL_INFLIGHT must be 1, 2 or 3\n"); exit(2);
        }
        limit=*setting-'0';
    }
    if (curl_global_init(CURL_GLOBAL_DEFAULT)) exit(1);
    for (int i=0;i<limit;i++) {
        if (pthread_create(&workers[i],NULL,inference_loop,NULL)) {
            fprintf(stderr,"Cannot start model client\n"); exit(1);
        }
    }
}
void model_stop(void) {
    pthread_mutex_lock(&mutex);
    stopping=true;
    pthread_cond_broadcast(&available);
    pthread_mutex_unlock(&mutex);
    for (int i=0;i<limit;i++) pthread_join(workers[i],NULL);
    while (head) {
        Task *t=head;
        head=head->next;
        json_object_put(t->frame);
        free(t);
    }
    for (int i=0;i<3;i++) {
        free(missions[i].prompt);
        free(missions[i].format);
    }
    curl_global_cleanup();
}
