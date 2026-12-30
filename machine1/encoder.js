/* One Annex-B access unit per packet, in decode order. */
import {vehicleName} from '../assets/fleet.js'
const utf8 = new TextEncoder()

export class CameraStream {
  constructor(canvas, id, runId, getSocket, changed) {
    this.canvas = canvas
    this.id = id
    this.runId = runId
    this.getSocket = getSocket
    this.changed = changed
    this.pending = new Map()
    this.serial = 0
    this.lastPosted = 0
    this.force = true
    this.capture = false
    this.keyframeAt = -Infinity
    this.fallback = false
    this.sent = 0
    this.context = canvas.getContext('2d', {alpha: false})
  }

  async configure(width, height, fps) {
    this.generation = (this.generation || 0) + 1
    const gen = this.generation
    this.closing()
    this.canvas.width = width
    this.canvas.height = height
    this.period = 1000 / fps
    this.fps = fps
    this.avc = width === 1280 && fps > 30 ? 'avc1.420028' : 'avc1.42001f'
    this.due = 0
    this.fallback = false
    this.ready = false
    this.force = true
    const settings = {
      width, height, framerate: fps, codec: this.avc,
      bitrate: fps < 60 ? (width === 640 ? 600000 : 1500000) : width === 1280 ? 6400000 : 2600000,
      latencyMode: 'realtime', avc: {format: 'annexb'}
    }
    try {
      if (!globalThis.VideoEncoder || !(await VideoEncoder.isConfigSupported(settings)).supported) {
        throw new Error('浏览器未提供 H.264 编码器')
      }
      if (this.generation !== gen) return
      this.encoder = new VideoEncoder({
        output: chunk => {
          const meta = this.pending.get(chunk.timestamp)
          this.pending.delete(chunk.timestamp)
          if (!meta || gen !== this.generation) return
          // Realtime encoders may silently skip inputs. A gap would make the
          // gateway discard subsequent deltas until the next independent IDR.
          for (const [stamp,older] of this.pending) {
            if (stamp>=chunk.timestamp) break
            if (older.capture) this.capture=true
            this.pending.delete(stamp)
          }
          const payload = new Uint8Array(chunk.byteLength)
          chunk.copyTo(payload)
          meta.keyframe = chunk.type === 'key'
          if (meta.capture && !meta.keyframe) {
            delete meta.capture
            this.capture = true
          }
          this.post(meta, payload)
        },
        error: err => {
          if (gen === this.generation) this.useFFmpeg(err)
        }
      })
      this.encoder.configure(settings)
    } catch (err) {
      if (gen === this.generation) this.useFFmpeg(err)
    }
    if (gen !== this.generation) return
    this.ready = true
    this.changed()
  }

  closing() {
    if (this.encoder && this.encoder.state !== 'closed') this.encoder.close()
    if ([...this.pending.values()].some(item => item.capture)) this.capture = true
    this.pending.clear()
    this.encoder = null
  }

  useFFmpeg(err) {
    this.closing()
    this.fallback = true
    this.changed()
    console.warn(vehicleName(this.id) + ' 使用本地 FFmpeg 转码', err.message)
  }

  post(meta, payload) {
    const socket = this.getSocket()
    if ((!meta.keyframe && meta.frame_id!==this.lastPosted+1) ||
        socket?.readyState !== WebSocket.OPEN || socket.bufferedAmount > (this.driving?175000:512000)) {
      this.force = true
      if (meta.capture) this.capture = true
      return
    }
    meta.payload_len = payload.byteLength
    const head = utf8.encode(JSON.stringify(meta))
    const packet = new Uint8Array(4 + head.length + payload.byteLength)
    new DataView(packet.buffer).setUint32(0, head.length)
    packet.set(head, 4)
    packet.set(payload, 4 + head.length)
    socket.send(packet)
    this.lastPosted=meta.frame_id
    this.lastSent=performance.now()
    ++this.sent
  }

  draw(src, state, now, fps=this.fps, jpeg=null) {
    if (!this.ready) return
    this.due = fps<1 ? now+1000/fps : Math.max(this.due + 1000/fps, now+500/fps)
    const {width, height} = this.canvas
    this.context.drawImage(src, 0, 0, width, height, 0, 0, width, height)
    if (this.getSocket()?.readyState !== WebSocket.OPEN || this.busy || this.encoder?.encodeQueueSize > (this.driving?1:2)) return
    const meta = {
      run_id: this.runId, uav_id: this.id, frame_id: ++this.serial, timestamp: Date.now(),
      position: [state.x, state.y, state.z],
      rotation: [state.yaw, state.pitch, state.roll],
      gimbal: state.gimbal, pan: state.pan, mission: state.mission || 'forest',
      camera_rotation: [state.yaw + state.pan, state.cameraPitch, state.cameraRoll],
      keyframe: true, codec: this.fallback ? 'jpeg' : this.avc, width, height, fps:Math.max(1,fps)
    }
    // Keep video available during climb-out. Until the survey camera starts at
    // 40 m, an automatic flight mostly sees its own pad and equipment.
    if(state.mode==='LANDED'||state.mode==='SWAP'||(!state.ground &&
      state.altitude<(state.mode==='AUTO'?40:10)))meta.parked=true
    const position=state.navigation?.contact ?? state.survey?.contact
    if(Array.isArray(position))meta.contact=position.slice()
    if(state.mission==='forest' && state.fireEpoch!=null)meta.fire_epoch=state.fireEpoch
    if (this.capture) {
      meta.capture = true
      this.capture = false
    }
    const keyFrame = this.force || meta.capture === true || now - this.keyframeAt >= (this.driving?350:980)
    this.force = false
    if (keyFrame) this.keyframeAt = now
    if (this.fallback) {
      meta.keyframe = keyFrame
      if(jpeg){
        this.post(meta,jpeg)
        return
      }
      this.busy = true
      const gen = this.generation
      this.canvas.toBlob(async blob => {
        try {
          const bytes=blob && new Uint8Array(await blob.arrayBuffer())
          if (bytes && gen===this.generation) this.post(meta,bytes)
          else if (meta.capture) this.capture=true
        } finally {
          this.busy = false
        }
      }, 'image/jpeg', this.driving ? .75 : .83)
      return
    }
    const stamp = Math.round(now * 1000)
    let frame
    try {
      frame = new VideoFrame(this.canvas, {timestamp: stamp})
      // A realtime encoder can discard frames under load without an output callback.
      if (this.pending.size >= 12) {
        const first = this.pending.keys().next().value
        if (this.pending.get(first).capture) this.capture = true
        this.pending.delete(first)
      }
      this.pending.set(stamp, meta)
      this.encoder.encode(frame, {keyFrame})
    } catch (err) {
      this.useFFmpeg(err)
    } finally {
      frame?.close()
    }
  }
}
