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
    unsigned epoch;
} Task;

static pthread_t workers[3];
static int limit=3;
static pthread_cond_t available = PTHREAD_COND_INITIALIZER;
static pthread_mutex_t mutex = PTHREAD_MUTEX_INITIALIZER;
static Task *head;
static int pending;
static atomic_bool stopping;
static atomic_uint epoch;
enum Service { PROBING, ONLINE, OFFLINE };
static atomic_int service;
static atomic_int busy;

static const char *model;
static const char *endpoint, *screen_url;
typedef struct {
    const char *name;
    char *prompt;
    char *format;
    char *labels[16];
    int count;
} Mission;
static Mission missions[]={{.name="forest"},{.name="power"},{.name="slide"},{.name="wildlife"},{.name="rescue"}};
#define MISSION_COUNT (sizeof missions / sizeof *missions)

static const Mission *mission_for(Json *task) {
    const char *name=strfield(task,"mission");
    for (size_t i=0;i<MISSION_COUNT;i++) if (!strcmp(missions[i].name,name)) return &missions[i];
    return NULL;
}
static void load_missions(void) {
    Json *settings=json_object_from_file("configs/inspection.json");
    Json *response=json_object_from_file("configs/response.json");
    for (size_t i=0;i<MISSION_COUNT;i++) {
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
        size_t count=json_object_array_length(events);
        if (!count || count>sizeof missions[i].labels / sizeof(char *)) exit(1);
        missions[i].count=(int)count;
        for (size_t k=0;k<count;k++) {
            missions[i].labels[k]=strdup(json_object_get_string(json_object_array_get_idx(events,k)));
            if (!missions[i].labels[k]) exit(1);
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
        "mode","source","manual","capture","wait_ms","ms","event","http_status",
        "route","screen_ms","screen_class","screen_score","completion_tokens"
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
    if (!strcmp(stage,"inferencing")) setnum(msg,"bytes",strlen(strfield(frame,"image"))*3/4);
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
    Json *req=json_tokener_parse("{\"temperature\":0,\"max_tokens\":24,"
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

// Accept exactly one complete JSON event. Match the small ASCII enum including
// its field name so duplicate keys, prose, trailing fragments and wrong tasks fail.
static bool parse_reply(Json *task,Response *response) {
    Json *root=parse(response->text,response->length);
    Json *choices=json_object_object_get(root,"choices");
    Json *choice=json_object_is_type(choices,json_type_array)?json_object_array_get_idx(choices,0):NULL;
    Json *content=json_object_object_get(json_object_object_get(choice,"message"),"content");
    const char *answer=json_object_get_string(content);
    const char *reason=strfield(choice,"finish_reason");
    const char *event=NULL;
    if (json_object_is_type(content,json_type_string) && strlen(answer)==(size_t)json_object_get_string_len(content)
            && (!*reason || !strcmp(reason,"stop"))) {
        // Only JSON whitespace outside strings may vary.
        const char *p=answer;
        const char *tokens[]={"{","\"event\"",":","\""};
        bool ok=true;
        for (int k=0;k<4;k++) {
            p+=strspn(p," \r\n\t");
            size_t n=strlen(tokens[k]);
            if (strncmp(p,tokens[k],n)) {ok=false; break;}
            p+=n;
        }
        const Mission *m=mission_for(task);
        if (ok) for (int i=0;i<m->count;i++) {
            const char *label=m->labels[i];
            size_t n=strlen(label);
            if (strncmp(p,label,n) || p[n]!='"') continue;
            p+=n+1;
            p+=strspn(p," \r\n\t");
            if (*p=='}' && !p[1+strspn(p+1," \r\n\t")]) event=label;
            break;
        }
    }
    Json *usage=json_object_object_get(root,"usage");
    if (number(usage,"completion_tokens")>0) setnum(task,"completion_tokens",number(usage,"completion_tokens"));
    if (!event) { json_object_put(root); return false; }
    if (*strfield(root,"model")) setstr(task,"model",strfield(root,"model"));
    setstr(task,"observed",event);
    json_object_put(root);
    static const struct { const char *label,*event,*priority,*summary; } rules[]={
        {"normal","normal","P3","本帧未见任务目标"},
        {"fog","fog","P3","判为云雾，未确认烟火"},
        {"smoke","smoke","P1","疑似烟雾，请复核原图"},
        {"fire","fire","P0","疑似明火，请立即复核"},
        {"both","both","P0","疑似烟雾与明火同时出现"},
        {"unknown","unknown","P2","当前画面无法判定，请换角度复核"},
        {"upright","normal","P3","主杆塔外观直立"},
        {"tilted","tower","P1","疑似杆塔倾斜"},
        {"not_visible","unknown","P2","未看清主杆塔"},
        {"landslide","debris","P1","疑似滑坡或泥石堆积"},
        {"person","person","P1","发现人影，请人工核实是否为走失人员"},
        {"cow","cow","P2","疑似牛类活动"},
        {"sheep","sheep","P2","疑似羊类活动"},
        {"pig","wild_boar","P2","疑似野猪活动"},
        {"none","normal","P3","未见清晰动物目标"},
        {"deer","deer","P2","疑似鹿类活动"},
        {"tiger","tiger","P1","疑似虎类活动，请复核"},
        {"bear","bear","P1","疑似棕熊活动，请复核"},
        {"other_animal","other_animal","P2","疑似动物，未能细分"}
    };
    for (size_t i=0;i<sizeof rules/sizeof *rules;i++) {
        if (strcmp(event,rules[i].label)) continue;
        const char *coarse=strfield(task,"screen_class");
        Json *point=json_object_object_get(task,"contact");
        bool located=json_object_is_type(point,json_type_array) && json_object_array_length(point)==2;
        bool conflict=!strcmp(strfield(task,"mission"),"wildlife") && strcmp(coarse,rules[i].event);
        bool weak=!located && !strcmp(coarse,"normal");
        if (!strcmp(strfield(task,"route"),"candidate") && (weak || conflict) &&
            strcmp(rules[i].priority,"P3") && strcmp(rules[i].event,"unknown")) {
            // Retain both predictions for review. A marginal negative without a
            // measured position is not enough to promote an incident or dispatch.
            setstr(task,"event",located?"other_animal":"unknown");
            setstr(task,"evidence",located?"动物类别存在分歧，请复核原图":"初筛与复核不一致，且没有目标估计点，请查看原图");
            setstr(task,"priority","P2");
            setstr(task,"confidence","unknown");
            json_object_object_add(task,"review",json_object_new_boolean(true));
            return true;
        }
        setstr(task,"event",rules[i].event);
        setstr(task,"priority",rules[i].priority);
        setstr(task,"evidence",rules[i].summary);
        setstr(task,"confidence","unknown");
        json_object_object_add(task,"review",json_object_new_boolean(strcmp(rules[i].priority,"P3")!=0));
        return true;
    }
    return false;
}

// Only a valid negative from the local screen may suppress a Qwen request.
static bool filtered(CURL *curl,Json *task) {
    if (number(task,"manual")) { setstr(task,"route","manual"); return false; }
    setstr(task,"route","fallback");
    if (!screen_url || !*screen_url) return false;
    model_progress(task,"screening",NULL);
    Response out={0};
    Json *req=json_object_new_object();
    setstr(req,"mission",strfield(task,"mission"));
    json_object_object_add(req,"image",json_object_get(json_object_object_get(task,"image")));
    curl_easy_setopt(curl,CURLOPT_URL,screen_url);
    curl_easy_setopt(curl,CURLOPT_POSTFIELDS,encode(req));
    curl_easy_setopt(curl,CURLOPT_WRITEDATA,&out);
    curl_easy_setopt(curl,CURLOPT_TIMEOUT_MS,1500L);
    int64_t start=mono_ms();
    long status=0;
    CURLcode rc=curl_easy_perform(curl);
    curl_easy_getinfo(curl,CURLINFO_RESPONSE_CODE,&status);
    setnum(task,"screen_ms",mono_ms()-start);
    json_object_put(req);
    if (rc!=CURLE_OK || status!=200) return false;
    Json *result=parse(out.text,out.length);
    Json *score=json_object_object_get(result,"score");
    Json *candidate=json_object_object_get(result,"candidate");
    double value=json_object_get_double(score);
    bool valid=(json_object_is_type(score,json_type_double) || json_object_is_type(score,json_type_int)) &&
        value>=0 && value<=1 && json_object_is_type(candidate,json_type_boolean) &&
        !strcmp(strfield(result,"mission"),strfield(task,"mission")) && *strfield(result,"label");
    const Mission *m=mission_for(task);
    // The first-stage negative label is always "normal", even though Qwen
    // distinguishes upright from not_visible on the power-line mission.
    bool known=!strcmp(strfield(result,"label"),"normal") ||
        (!strcmp(m->name,"wildlife") && !strcmp(strfield(result,"label"),"wild_boar"));
    for(int i=0;i<m->count;i++)
        if(!strcmp(strfield(result,"label"),m->labels[i])) known=true;
    valid=valid && known && (json_object_get_boolean(candidate) || !strcmp(strfield(result,"label"),"normal"));
    bool skip=valid && !json_object_get_boolean(candidate);
    if (valid) {
        json_object_object_add(task,"screen_score",json_object_new_double(value));
        setstr(task,"screen_class",strfield(result,"label"));
        setstr(task,"route",skip?"filtered":"candidate");
    }
    json_object_put(result);
    if (!skip) return false;
    setstr(task,"model","YOLO11n-cls INT8");
    setstr(task,"event","unflagged");
    setstr(task,"evidence","初筛未命中，本帧未送 Qwen");
    setstr(task,"priority","P3");
    setnum(task,"ms",0);
    json_object_object_add(task,"review",json_object_new_boolean(false));
    return true;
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
    else if (!parse_reply(task,&out)) fail(task,"模型未返回合规的单字段 JSON，需复核");
    json_object_put(request);
}

// Descriptions use a separate low-priority request. Keep the first frame
// unchanged and never let prose enter the event parser or flight commands.
void model_describe(Json *frame) {
    Json *job=json_object_new_object();
    setstr(job,"type","ALERT_NOTE");
    const char *keys[]={"run_id","task_id","incident_id","image","mission","evidence"};
    for (size_t i=0;i<sizeof keys/sizeof *keys;i++) setstr(job,keys[i],strfield(frame,keys[i]));
    model_submit(job,4);
}

static void send_note(Json *j,const char *text) {
    json_object_object_del(j,"image");
    setstr(j,"description",text?text:strfield(j,"evidence"));
    setstr(j,"source",text?"model":"template");
    emit(j);
}

static void describe(CURL *curl,Json *job) {
    Json *req=make_request(job);
    if (!req) {send_note(job,NULL);return;}
    char prompt[512];
    snprintf(prompt,sizeof prompt,"图像巡检。用简短中文说明画面中间区域可见的物体，限16个汉字。"
             "不要推断原因、时间、天气、身份。只回答 description。线索供参考：%s。",strfield(job,"evidence"));
    Json *msg=json_object_array_get_idx(json_object_object_get(req,"messages"),0);
    setstr(json_object_array_get_idx(json_object_object_get(msg,"content"),1),"text",prompt);
    Json *fmt=json_tokener_parse("{\"type\":\"json_schema\",\"json_schema\":{\"name\":\"observation_note\","
        "\"strict\":true,\"schema\":{\"type\":\"object\",\"additionalProperties\":false,"
        "\"properties\":{\"description\":{\"type\":\"string\",\"pattern\":\"^画面(中|中央|中部|左侧|右侧|上方|下方)(可见|出现|有|疑似)[一-龥]{2,19}。$\"}},"
        "\"required\":[\"description\"]}}}");
    json_object_object_add(req,"response_format",fmt);
    setnum(req,"max_tokens",56);
    Response out={0};
    curl_easy_setopt(curl,CURLOPT_URL,endpoint);
    curl_easy_setopt(curl,CURLOPT_POSTFIELDS,encode(req));
    curl_easy_setopt(curl,CURLOPT_WRITEDATA,&out);
    curl_easy_setopt(curl,CURLOPT_TIMEOUT_MS,10000L);
    CURLcode rc=curl_easy_perform(curl);
    long code=0;
    curl_easy_getinfo(curl,CURLINFO_RESPONSE_CODE,&code);
    Json *root=(rc==CURLE_OK && code==200)?parse(out.text,out.length):NULL;
    Json *choices=json_object_object_get(root,"choices");
    Json *first=json_object_is_type(choices,json_type_array)?json_object_array_get_idx(choices,0):NULL;
    const char *reply=strfield(json_object_object_get(first,"message"),"content");
    Json *result=parse(reply,strlen(reply));
    const char *text=strfield(result,"description");
    // A syntactically valid string can still be clipped or speculate beyond
    // the camera frame. Prefer the verified event label in those cases.
    const char *unseen[]={"爆炸","起因","引发","冲毁","伤亡","死亡","失踪","被困","纵火","雨夜","夜间"};
    bool valid=json_object_is_type(json_object_object_get(result,"description"),json_type_string) &&
        json_object_object_length(result)==1 && !strcmp(strfield(first,"finish_reason"),"stop") &&
        !strncmp(text,"画面",6) && strlen(text)>=21 && strlen(text)<=75 &&
        !strpbrk(text,"\r\n<>") && !strcmp(text+strlen(text)-3,"。") &&
        !strstr(text,"、。") && !strstr(text,"，。");
    for(size_t i=0;valid && i<sizeof unseen/sizeof *unseen;i++)if(strstr(text,unseen[i]))valid=false;
    send_note(job,valid?text:NULL);
    json_object_put(result);
    json_object_put(root);
    json_object_put(req);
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
        if (is(t->frame,"ALERT_NOTE")) {
            if (!stopping && t->epoch==epoch && mono_ms()-t->queued<30000) describe(curl,t->frame);
            else send_note(t->frame,NULL);
            --busy;
            json_object_put(t->frame);
            free(t);
            continue;
        }
        setnum(t->frame,"wait_ms",mono_ms()-t->queued);
        bool cancelled=false;
        if (mono_ms()-t->queued > 30000) fail(t->frame,"任务排队超时");
        else if (!mission_for(t->frame)) fail(t->frame,"无效巡检任务");
        else {
            bool blocked=filtered(curl,t->frame);
            cancelled=stopping || t->epoch!=epoch;
            if (!cancelled && !blocked) infer(curl,t->frame);
        }
        --busy;
        if (cancelled) model_progress(t->frame,"skipped","模式已切换，未送 Qwen");
        else finish(t->frame);
        json_object_put(t->frame);
        free(t);
    }
    curl_slist_free_all(headers);
    curl_easy_cleanup(curl);
    return NULL;
}

static void skip(Task *t,const char *reason) {
    if (is(t->frame,"ALERT_NOTE")) send_note(t->frame,NULL);
    else model_progress(t->frame,"skipped",reason);
    json_object_put(t->frame);
    free(t);
}

void model_skip_queued(void) {
    pthread_mutex_lock(&mutex);
    ++epoch;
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
        if (is(task,"ALERT_NOTE")) send_note(task,NULL);
        else model_progress(task,"failed","无法分配任务内存");
        json_object_put(task);
        return;
    }
    t->frame=task;
    t->priority=priority;
    t->queued=mono_ms();
    t->epoch=epoch;
    Task *replaced=NULL;
    pthread_mutex_lock(&mutex);
    // Coalesce periodic samples, never discard an explicit operator request silently.
    if (priority>0 && !is(task,"ALERT_NOTE")) {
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
    if (pending >= FLEET_SIZE+3) {
        pthread_mutex_unlock(&mutex);
        if (is(task,"ALERT_NOTE")) send_note(task,NULL);
        else { fail(task,"推理队列已满"); finish(task); }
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
    if (!is(task,"ALERT_NOTE")) model_progress(task,"queued",NULL);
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
    json_object_object_add(j,"screen_enabled",json_object_new_boolean(screen_url && *screen_url));
}
void model_start(void) {
    model=getenv("PATROL_MODEL");
    if (!model) model="Qwen/Qwen3.5-0.8B";
    endpoint=getenv("PATROL_API");
    if (!endpoint) endpoint="http://127.0.0.1:8000/v1/chat/completions";
    screen_url=getenv("PATROL_SCREEN_API");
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
    for (size_t i=0;i<MISSION_COUNT;i++) {
        for(int k=0;k<missions[i].count;k++) free(missions[i].labels[k]);
        free(missions[i].prompt);
        free(missions[i].format);
    }
    curl_global_cleanup();
}
