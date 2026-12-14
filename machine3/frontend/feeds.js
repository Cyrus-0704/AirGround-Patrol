import {$,text,icon,drone,num,unit,percentile} from './ui.js';
import {colors} from './map.js';

export function createFeeds(select, getSelected, askKeyframe) {
  const screen = $('screen');
  const feeds = [1,2,3].map(id => {
    const btn = document.createElement('button');
    btn.className = 'feed';
    btn.style.setProperty('--uav',colors[id-1]);
    btn.title = '打开 '+drone(id)+' 远程驾驶';
    btn.innerHTML = '<canvas></canvas><div class="empty">'+icon('video')+'<span>等待视频流</span></div>'+
      '<div class="feedTop"><span>'+drone(id)+'</span>'+icon('expand')+'</div><div class="feedFoot"></div>';
    btn.onclick = () => select(id);
    $('streams').append(btn);
    return {id,btn,canvas:btn.firstElementChild,decoder:null,delays:[],frames:0,bytes:0,last:0,run:null,codec:null};
  });
  function copy(el,source,w,h) {
    if (el.width !== w || el.height !== h) {
      el.width = w;
      el.height = h;
    }
    el.getContext('2d',{alpha:false}).drawImage(source,0,0,w,h);
  }
  function syncScreen() {
    for (const f of feeds) {
      f.btn.classList.toggle('selected',f.id === getSelected());
      if (f.id !== getSelected()) continue;
      if (f.last) copy(screen,f.canvas,f.canvas.width,f.canvas.height);
      const empty = f.btn.querySelector('.empty');
      $('screenState').hidden = empty.hidden;
      $('hud').hidden = !empty.hidden;
      text('screenState',empty.textContent);
    }
  }
  function stop(f,notice) {
    if (f.decoder && f.decoder.state !== 'closed') f.decoder.close();
    f.decoder = null;
    f.last = 0;
    f.reading = null;
    f.frames = 0;
    f.delays = [];
    f.btn.querySelector('.empty').hidden = false;
    f.btn.querySelector('.empty span').textContent = notice;
    f.btn.querySelector('.feedFoot').textContent = '';
    if (f.id === getSelected()) syncScreen();
  }
  function start(f,meta) {
    const codec = meta.codec || 'avc1.42001f';
    f.codec = codec;
    f.run = meta.run_id;
    f.delays = [];
    f.decoder = new VideoDecoder({
      output(frame) {
        try {
          copy(f.canvas,frame,frame.displayWidth,frame.displayHeight);
          const empty = f.btn.querySelector('.empty');
          empty.hidden = true;
          f.last = performance.now();
          f.frames++;
          const ms = Date.now()-frame.timestamp/1000;
          if (ms >= 0 && ms < 30000) {
            f.delays.push(ms);
            if (f.delays.length > 150) f.delays.shift();
          }
          if (getSelected() === f.id && !$('pilot').hidden) {
            copy(screen,f.canvas,frame.displayWidth,frame.displayHeight);
            $('screenState').hidden = true;
            $('hud').hidden = false;
          }
        } finally { frame.close(); }
      },
      error() { stop(f,'解码异常，等待关键帧'); askKeyframe(); }
    });
    f.decoder.configure({codec,optimizeForLatency:true,hardwareAcceleration:'prefer-software'});
  }
  function packet(buffer) {
    if (!(buffer instanceof ArrayBuffer) || buffer.byteLength < 5) return;
    const len = new DataView(buffer).getUint32(0);
    if (len > 8192 || len+4 >= buffer.byteLength) return;
    let meta;
    try { meta = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,4,len))); }
    catch { return; }
    const f = feeds[meta.uav_id-1];
    if (!f || meta.payload_len !== buffer.byteLength-len-4 || !Number.isFinite(meta.timestamp)) return;
    f.bytes += buffer.byteLength;
    if (!window.VideoDecoder) { stop(f,'浏览器不支持 H.264，请用 localhost 访问'); return; }
    // Allow short bursts after a resize without retaining more than ~190 ms at 64 Hz.
    const backlog = meta.fps >= 60 ? 12 : 5;
    if (f.decoder && (f.run !== meta.run_id || f.codec !== meta.codec || f.decoder.decodeQueueSize > backlog)) {
      stop(f,'同步关键帧中');
      if (!meta.keyframe) askKeyframe();
    }
    if (!f.decoder && !meta.keyframe) return;
    try {
      if (!f.decoder) start(f,meta);
      f.decoder.decode(new EncodedVideoChunk({
        type:meta.keyframe ? 'key' : 'delta',timestamp:Math.round(meta.timestamp*1000),
        data:new Uint8Array(buffer,4+len)
      }));
    } catch {
      stop(f,'无法解码 H.264');
      askKeyframe();
    }
  }
  let since = performance.now();
  function stats(replay) {
    const now = performance.now(), elapsed = (now-since)/1000;
    since = now;
    let bytes = 0, fps = 0, active = 0;
    for (const f of feeds) {
      bytes += f.bytes;
      if (f.last && now-f.last > 2500) stop(f,'视频流中断');
      if (f.last) {
        active++;
        fps += f.frames/elapsed;
        f.reading = {width:f.canvas.width,height:f.canvas.height,fps:f.frames/elapsed,
          mbps:f.bytes*8/1e6/elapsed,delay:replay ? null : percentile(f.delays)};
        const detail = f.btn.querySelector('.feedFoot');
        detail.textContent = f.canvas.width+'×'+f.canvas.height+'   '+num(f.frames/elapsed)+' FPS';
      }
      f.bytes = 0;
      f.frames = 0;
    }
    const mbps = active ? bytes*8/1e6/elapsed : null;
    const delay = replay ? null : percentile(feeds.flatMap(f => f.delays));
    text('videoCount',active+' / 3');
    text('bandwidth',unit(mbps,'Mbps',2));
    text('videoDelay',unit(delay,'ms'));
    return {mbps,delay,fps:active ? fps/active : null};
  }
  return {packet,stats,syncScreen,reading:id => feeds[id-1]?.reading ?? null,
    fresh(id) { const last=feeds[id-1]?.last; return !!last && performance.now()-last<425; },
    reset() { feeds.forEach(f => stop(f,'等待视频流')); }};
}
