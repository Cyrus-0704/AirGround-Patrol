import {$,text,drone,num,unit,percentile} from './ui.js';
import {ids} from '../../assets/fleet.js';

// One active decoder for both air and ground. Other packets only update the
// transport counters. A change of device starts with an independent keyframe.
export function createFeeds(select, getSelected, askKeyframe) {
  const screen=$('screen'), preview=$('preview'), decoder=new TextDecoder();
  const arrivals=ids.map(()=>0);
  let count=ids.length, focused=0, entered=0, id=0, codec='', run='', width=0, height=0;
  let video=null, surface, last=0, frames=0, bytes=0, streamBytes=0, reading=null;
  let since=performance.now(), started=since, delays=[], captured=0, offset=0;
  // Some Windows H.264 hardware decoders queue up to eight pictures even
  // with optimizeForLatency. Only the selected feed is decoded here.
  let acceleration='prefer-software';
  const clocks=[];
  function clock(sent,remote,received) {
    const rtt=received-sent;
    if (!Number.isFinite(remote) || !Number.isFinite(rtt) || rtt<0 || rtt>1500) return;
    // Minimum-RTT midpoint limits the error from a congested control channel.
    clocks.push({rtt,offset:sent+rtt/2-remote});
    if (clocks.length>12) clocks.shift();
    offset=clocks.reduce((a,b)=>a.rtt<=b.rtt?a:b).offset;
  }
  $('openFeed').onclick=()=>select(getSelected());
  function copy(el,source,w,h) {
    if (el.width!==w || el.height!==h) {
      el.width=w;
      el.height=h;
    }
    el.getContext('2d',{alpha:false}).drawImage(source,0,0,w,h);
  }
  function stop(notice) {
    if (video && video.state!=='closed') video.close();
    video=null;
    last=captured=frames=streamBytes=0;
    started=performance.now();
    reading=null;
    delays=[];
    $('feedState').hidden=$('screenState').hidden=false;
    $('hud').hidden=true;
    text('feedState',notice);
    text('screenState',notice);
    text('feedSize','');
    text('feedRate','');
  }
  function syncScreen() {
    const next=getSelected();
    if (next!==id) {
      id=next;
      stop('等待视频流');
      text('feedName',drone(id)+' · 图传');
      $('openFeed').title='打开 '+drone(id)+' 驾驶视角';
      if (id && !focused) askKeyframe(id);
    } else if (last) {
      const nextSurface=$('pilot').hidden?preview:screen;
      if (surface!==nextSurface) {
        copy(nextSurface,surface,surface.width,surface.height);
        surface=nextSurface;
      }
    }
  }
  function focus(next) {
    if (next!==focused) {
      focused=next;
      entered=performance.now();
    }
    syncScreen();
  }
  function start(meta) {
    codec=meta.codec || 'avc1.42001f';
    width=meta.width;
    height=meta.height;
    run=meta.run_id;
    const instance=new VideoDecoder({
      output(frame) {
        try {
          if (instance!==video || id!==getSelected()) return;
          surface=$('pilot').hidden?preview:screen;
          copy(surface,frame,frame.displayWidth,frame.displayHeight);
          if (!last) {
            $('feedState').hidden=$('screenState').hidden=true;
            $('hud').hidden=false;
            text('feedSize',frame.displayWidth+' × '+frame.displayHeight);
            started=performance.now();
          }
          captured=frame.timestamp/1000;
          last=performance.now();
          const delay=last-captured;
          if (delay>=0 && delay<30000) {
            delays.push(delay);
            if (delays.length>150) delays.shift();
          }
          frames++;
        } finally { frame.close(); }
      },
      error(error) {
        if (instance!==video) return;
        if (error?.name==='NotSupportedError') acceleration='no-preference';
        stop('解码异常，等待关键帧');
        askKeyframe(id);
      }
    });
    video=instance;
    video.configure({codec,optimizeForLatency:true,hardwareAcceleration:acceleration});
  }
  function packet(buffer,replay=false) {
    if (!(buffer instanceof ArrayBuffer) || buffer.byteLength<5) return;
    const len=new DataView(buffer).getUint32(0);
    if (len>8192 || len+4>=buffer.byteLength) return;
    let meta;
    try { meta=JSON.parse(decoder.decode(new Uint8Array(buffer,4,len))); }
    catch { return; }
    const source=meta.uav_id;
    if (!Number.isInteger(source) || source<1 || source>count ||
        meta.payload_len!==buffer.byteLength-len-4 || !Number.isFinite(meta.timestamp)) return;
    const now=performance.now();
    arrivals[source-1]=now;
    bytes+=buffer.byteLength;
    if (source!==id || (focused && source!==focused)) return;
    if (!window.VideoDecoder) { stop('请用支持 H.264 的本地浏览器'); return; }
    if (video && (run!==meta.run_id || codec!==(meta.codec || 'avc1.42001f') ||
        width!==meta.width || height!==meta.height || video.decodeQueueSize>(focused?2:5)))
      stop('同步关键帧中');
    if (!video && !meta.keyframe) {
      askKeyframe(id);
      return;
    }
    try {
      if (!video) start(meta);
      streamBytes+=buffer.byteLength;
      // Project camera capture onto performance.now() before decoding. Playback
      // has no live clock. A future stamp cannot extend a control lease.
      const age=replay?0:Date.now()-meta.timestamp-offset;
      const acquired=now-(age < -100 ? 30000 : Math.max(0,Math.min(30000,age)));
      video.decode(new EncodedVideoChunk({
        type:meta.keyframe?'key':'delta',timestamp:Math.round(acquired*1000),
        data:new Uint8Array(buffer,4+len)
      }));
    } catch {
      stop('无法解码 H.264');
      askKeyframe(id);
    }
  }
  function stats(replay) {
    const now=performance.now(), elapsed=(now-since)/1000;
    const active=arrivals.slice(0,count).filter(t=>t && now-t<2500).length;
    if (last && now-last>2500) stop('视频流中断');
    const mbps=active && elapsed>0 ? bytes*8/1e6/elapsed : null;
    const delay=replay ? null : percentile(delays);
    if (last && now-started>=450) {
      const duration=(now-started)/1000;
      reading={width:surface.width,height:surface.height,fps:frames/duration,
        mbps:streamBytes*8/1e6/duration,delay,priority:!!focused};
      text('feedRate',num(reading.fps)+' FPS');
      frames=streamBytes=0;
      started=now;
    }
    bytes=0;
    since=now;
    text('feedAction',replay?'查看回放':'进入驾驶');
    text('videoCount',focused?drone(focused)+' · 单路优先':active+' / '+count);
    text('bandwidth',unit(mbps,'Mbps',2));
    text('videoDelay',unit(delay,'ms'));
    return {mbps,delay,fps:reading?.fps??null};
  }
  return {packet,stats,syncScreen,focus,clock,reading:key=>key===id?reading:null,
    setCount(next) { count=next; syncScreen(); },
    fresh(key) { return !!last && key===id && (!focused || key===focused && captured>=entered) && performance.now()-captured<425; },
    reset() { arrivals.fill(0); clocks.length=offset=0; stop('等待视频流'); }};
}
