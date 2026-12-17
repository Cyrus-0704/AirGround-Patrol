#include "../common/patrol.h"

#ifdef WITH_FALLBACK
#include <arpa/inet.h>
#include <stdio.h>
#include <stdlib.h>
#include <libavcodec/avcodec.h>
#include <libavutil/opt.h>
#include <libswscale/swscale.h>

/* The router thread owns one independent decoder/encoder pair per camera. */
typedef struct {
    AVCodecContext *decoder, *encoder;
    AVFrame *source, *yuv;
    AVPacket *packet;
    struct SwsContext *scale;
    int64_t pts;
} Stream;

static Stream streams[FLEET_SIZE];

static void reset(Stream *s) {
    sws_freeContext(s->scale);
    av_frame_free(&s->yuv);
    av_frame_free(&s->source);
    av_packet_free(&s->packet);
    avcodec_free_context(&s->decoder);
    avcodec_free_context(&s->encoder);
    *s = (Stream){0};
}
static void shutdown_streams(void) {
    for (int i = 0; i < FLEET_SIZE; ++i) reset(&streams[i]);
}

static bool init(Stream *s, int w, int h, int fps) {
    const AVCodec *jpeg = avcodec_find_decoder(AV_CODEC_ID_MJPEG);
    const AVCodec *h264 = avcodec_find_encoder_by_name("libx264");
    if (!jpeg || !h264) return false;
    s->source = av_frame_alloc();
    s->yuv = av_frame_alloc();
    s->packet = av_packet_alloc();
    s->decoder = avcodec_alloc_context3(jpeg);
    AVCodecContext *enc = s->encoder = avcodec_alloc_context3(h264);
    if (!s->source || !s->yuv || !s->packet || !s->decoder || !enc) return false;
    s->decoder->max_pixels = 1280 * 736;
    if (avcodec_open2(s->decoder, jpeg, NULL) < 0) return false;
    enc->width = s->yuv->width = w;
    enc->height = s->yuv->height = h;
    enc->pix_fmt = s->yuv->format = AV_PIX_FMT_YUV420P;
    enc->time_base = (AVRational){1, fps};
    enc->framerate = (AVRational){fps, 1};
    enc->thread_count = 1;
    enc->gop_size = fps;
    enc->max_b_frames = 0;
    enc->bit_rate = fps < 60 ? (w == 640 ? 600000 : 1500000) : w == 1280 ? 6400000 : 2600000;
    enc->level = w == 1280 && fps > 30 ? 40 : 31;
    av_opt_set(enc->priv_data, "preset", "ultrafast", 0);
    av_opt_set(enc->priv_data, "tune", "zerolatency", 0);
    av_opt_set(enc->priv_data, "profile", "baseline", 0);
    av_opt_set(enc->priv_data, "forced-idr", "1", 0);
    av_opt_set(enc->priv_data, "x264-params", "annexb=1:repeat-headers=1:scenecut=0", 0);
    return avcodec_open2(enc, h264, NULL) == 0 && av_frame_get_buffer(s->yuv, 32) == 0;
}

static bool convert(Stream *s, const unsigned char *jpeg, size_t n, bool keyframe) {
    AVFrame *src = s->source, *dst = s->yuv;
    AVPacket *p = s->packet;
    if (av_new_packet(p, (int)n) < 0) return false;
    memcpy(p->data, jpeg, n);
    int rc = avcodec_send_packet(s->decoder, p);
    av_packet_unref(p);
    if (rc < 0 || avcodec_receive_frame(s->decoder, src) < 0 ||
        src->width != dst->width || src->height != dst->height ||
        av_frame_make_writable(dst) < 0) return false;
    s->scale = sws_getCachedContext(s->scale, src->width, src->height, src->format,
        dst->width, dst->height, dst->format, SWS_FAST_BILINEAR, NULL, NULL, NULL);
    if (!s->scale || sws_scale(s->scale, (const uint8_t *const*)src->data, src->linesize,
         0, src->height, dst->data, dst->linesize) != dst->height) return false;
    dst->pts = s->pts++;
    dst->pict_type = keyframe ? AV_PICTURE_TYPE_I : AV_PICTURE_TYPE_NONE;
    return avcodec_send_frame(s->encoder, dst) == 0 && avcodec_receive_packet(s->encoder, p) == 0;
}
#endif

unsigned char *transcode(Json *header, const unsigned char *jpeg, size_t n, size_t *out_n) {
    *out_n = 0;
#ifdef WITH_FALLBACK
    static bool started;
    int id = number(header, "uav_id");
    int w = number(header, "width"), h = number(header, "height");
    int fps = number(header, "fps");
    if (fps < 1 || fps > 64) fps = w == 1280 ? 15 : 10;
    if (id < 1 || id > FLEET_SIZE || !jpeg || n < 4 || n > MAX_PACKET ||
        !((w == 640 && h == 360) || (w == 1280 && h == 720))) return NULL;
    if (!started) {
        av_log_set_level(AV_LOG_ERROR);
        atexit(shutdown_streams);
        started = true;
    }
    Stream *s = &streams[id - 1];
    if (!s->encoder || s->encoder->width != w || s->encoder->height != h || s->encoder->framerate.num != fps) {
        reset(s);
        if (!init(s, w, h, fps)) {
            fprintf(stderr, "Cannot start local MJPEG/libx264 transcoder for UAV-%02d\n", id);
            reset(s);
            return NULL;
        }
    }
    if (!convert(s, jpeg, n, number(header, "keyframe") || number(header, "capture"))) {
        reset(s);
        return NULL;
    }
    AVPacket *p = s->packet;
    setstr(header, "codec", s->encoder->level == 40 ? "avc1.420028" : "avc1.42001f");
    json_object_object_add(header, "keyframe", json_object_new_boolean((p->flags & AV_PKT_FLAG_KEY) != 0));
    setnum(header, "payload_len", p->size);
    const char *json = encode(header);
    size_t len = strlen(json);
    size_t total = 4 + len + p->size;
    unsigned char *out = len <= MAX_HEADER && total <= MAX_PACKET ? malloc(total) : NULL;
    if (out) {
        uint32_t prefix = htonl((uint32_t)len);
        memcpy(out, &prefix, 4);
        memcpy(out + 4, json, len);
        memcpy(out + 4 + len, p->data, p->size);
        *out_n = total;
    }
    av_packet_unref(p);
    return out;
#else
    (void)header;
    (void)jpeg;
    (void)n;
    return NULL;
#endif
}
