import {$, text, num, unit} from './ui.js';
import {routeHint} from '../../assets/route-layers.js';
import {windLabel} from '../../assets/weather.js';

const rad = Math.PI/180;
const wrap = angle => (angle % 360 + 360) % 360;
const signed = angle => wrap(angle+180)-180;
const cardinal = ['北','东北','东','东南','南','西南','西','西北'];
const ink = '#ffffff', mint = '#64ffda', glass = '#080d14cc';
const valid = Number.isFinite;
// Airframe +Z uses a right-handed world. Canvas angles increase clockwise.
// A right bank is negative in telemetry and positive on the pilot's display.
export const bankDegrees = roll => -roll;
const clamp = (v,low,high) => Math.min(high,Math.max(low,v));

function duration(seconds) {
  if (!valid(seconds)) return '—';
  const value = Math.max(0,Math.floor(seconds));
  const parts = [Math.floor(value / 60) % 60, value % 60];
  if (value >= 3600) parts.unshift(Math.floor(value / 3600));
  return parts.map(v => String(v).padStart(2,'0')).join(':');
}

// Bearings use the same north (-Z), east (+X) convention as the flight engine.
export function homeVector(p) {
  const end=p?.pad ?? p?.reentry ?? p?.home;
  if (!end || ![p.x,p.z,...end].every(valid)) return {};
  const dx = end[0]-p.x, dz = end[1]-p.z;
  const distance = Math.hypot(dx,dz);
  return {distance,bearing:distance < 1 ? null : wrap(Math.atan2(dx,-dz)/rad)};
}

function label(ctx, value, x, y, size, color = ink, weight = 600) {
  ctx.font = weight+' '+size+'px "Segoe UI","Microsoft YaHei UI",sans-serif';
  ctx.fillStyle = color;
  ctx.fillText(value,x,y);
}
function plate(ctx,x,y,w,h,r=8) {
  ctx.beginPath();
  ctx.roundRect(x,y,w,h,r);
  ctx.fillStyle = glass;
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = '#ffffff4d';
  ctx.stroke();
}
function segment(ctx,ax,ay,bx,by,stroke=ink,thickness=1) {
  ctx.beginPath();
  ctx.moveTo(ax,ay);
  ctx.lineTo(bx,by);
  ctx.strokeStyle = stroke;
  ctx.lineWidth = thickness;
  ctx.stroke();
}
function heading(ctx, w, yaw, bearing, tight, reading, turnRate) {
  if (!valid(yaw)) return;
  const size = Math.min(442,w*(tight ? .63 : .44));
  const step = size/104;
  const y = tight ? 58 : 37;
  ctx.save();
  ctx.translate(w/2,y);
  ctx.shadowBlur = 3;
  ctx.shadowColor = '#000';
  ctx.textAlign = 'center';
  for (let d = Math.ceil((yaw-50)/5)*5; d < yaw+50; d+=5) {
    const a = wrap(d), x = (d-yaw)*step;
    const major = a % 15 === 0, direction = a % 45 === 0;
    segment(ctx,x,0,x,major ? -10 : -5,major ? ink : '#fff9',major ? 1.7 : 1);
    if (major && (direction || size>215)) {
      label(ctx,direction ? cardinal[a/45] : a,x,-20,direction ? 13 : 11,direction ? ink : '#eceff7');
    }
  }
  if (valid(bearing)) {
    const x = signed(bearing-yaw)*step;
    if (Math.abs(x)<size/2-4 && Math.abs(x)>35) {
      ctx.fillStyle = mint;
      ctx.beginPath();
      ctx.arc(x,12,9,0,Math.PI*2);
      ctx.fill();
      label(ctx,'H',x,12,11,'#04130f',750);
    }
  }
  plate(ctx,-31,6,62,27);
  segment(ctx,0,-9,0,4,mint,2.5);
  label(ctx,String(wrap(Math.round(reading))).padStart(3,'0')+'°',0,19,17,mint,700);
  if (Math.abs(turnRate)>4) {
    const side=Math.sign(turnRate);
    segment(ctx,37*side,14,43*side,19,mint,2);
    segment(ctx,43*side,19,37*side,24,mint,2);
  }
  ctx.restore();
}

function tape(ctx,w,h,reading,left,compact,measured) {
  if (!valid(reading)) return;
  const sign = left ? 1 : -1;
  const y = h*.485;
  const inset = compact ? 10 : 20;
  const boxWidth = compact ? 64 : 84;
  const x = left ? inset : w-inset;
  const edge = x + sign*(boxWidth+8);
  const length = Math.min(112,Math.max(36,(h-225)*.36));
  const unitStep = left ? 1 : 5;
  const px = length/8;
  ctx.save();
  ctx.textAlign = 'center';
  if (!compact && length>48) {
    const start = Math.max(0,Math.floor(reading/unitStep)-8);
    for (let v=start;v<=Math.ceil(reading/unitStep)+8;v++) {
      const dy = (reading/unitStep-v)*px;
      if (Math.abs(dy)>length || Math.abs(dy)<30) continue;
      const major = v%2===0;
      segment(ctx,edge,y+dy,edge-sign*(major ? 13 : 6),y+dy,major?ink:'#ffffffca',major?1.6:1);
      if (major) label(ctx,v*unitStep,edge-sign*33,y+dy,12);
    }
  }
  const start = left ? x : x-boxWidth;
  const center = start+boxWidth/2;
  plate(ctx,start,y-21,boxWidth,42);
  segment(ctx,edge-sign*6,y,edge+sign*5,y,mint,2);
  label(ctx,left?'地速 m/s':'离地 m',center,y-10,11,'#c7e0e1',500);
  label(ctx,num(measured,1),center,y+8,compact?16:19);
  ctx.restore();
}

export function attitude(ctx,w,h,pitch,roll) {
  ctx.save();
  ctx.translate(w/2,h*.485);
  const radius = clamp(Math.min(w*.11,h*.18),39,95);
  const axis = radius*.7;
  if (valid(pitch) && valid(roll) && w>430 && h>310) {
    const bank = bankDegrees(roll)*rad;
    // Pitch marks follow the airframe, labels stay readable and the reticle stays fixed.
    ctx.save();
    ctx.rotate(bank);
    const interval = clamp(h/155,2,4);
    ctx.textAlign = 'center';
    for (let angle=-50;angle<=50;angle+=10) {
      const dy = (pitch-angle)*interval;
      if (Math.abs(dy)>radius*.74) continue;
      const outer = angle===0 ? radius : axis, inner = Math.max(30,radius*.34);
      if (outer<inner+5) continue;
      ctx.setLineDash(angle<0 ? [4,4]:[]);
      for (const side of [-1,1]) {
        const color = angle===0 ? '#ffffff' : '#ffffffbf';
        segment(ctx,side*inner,dy,side*outer,dy,color,angle===0 ? 1.8 : 1.25);
        segment(ctx,side*outer,dy,side*outer,dy+(angle<0?-4:4),color,1.2);
      }
      if (angle && h>375) {
        ctx.save();
        ctx.translate(outer+19,dy);
        ctx.rotate(-bank);
        label(ctx,(angle>0?'+':'')+angle+'°',0,0,11,'#ffffffef');
        ctx.restore();
      }
    }
    ctx.restore();
    for (let a=-45;a<=45;a+=15) {
      const t = a*rad;
      const l = a%30===0 ? 7 : 4;
      segment(ctx,Math.sin(t)*radius,-Math.cos(t)*radius,Math.sin(t)*(radius+l),-Math.cos(t)*(radius+l),'#ffffffdc',1.5);
    }
    ctx.save();
    ctx.rotate(bank);
    ctx.fillStyle = mint;
    ctx.beginPath();
    ctx.moveTo(0,-radius);
    ctx.lineTo(-4,-radius+8);
    ctx.lineTo(4,-radius+8);
    ctx.fill();
    ctx.restore();
  }
  for (const side of [-1,1]) {
    segment(ctx,side*10,0,side*25,0,ink,2.5);
    segment(ctx,side*10,0,side*5,6,ink,2.5);
  }
  ctx.beginPath();
  ctx.arc(0,0,2.4,0,Math.PI*2);
  ctx.fillStyle=mint;
  ctx.fill();
  ctx.restore();
}

export function instruments() {
  const canvas = $('instruments');
  const ctx = canvas.getContext('2d');
  const ambient = $('ambient').getContext('2d',{alpha:false});
  let lastBackdrop = 0;
  let state = null, target = null, bearing = null, frame = 0;
  function paint() {
    frame = 0;
    if (!target || $('pilot').hidden || $('pilot').classList.contains('noHud')) return;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    const dpr = Math.min(window.devicePixelRatio || 1,2);
    if (canvas.width !== Math.round(w*dpr) || canvas.height !== Math.round(h*dpr)) {
      canvas.width = Math.round(w*dpr);
      canvas.height = Math.round(h*dpr);
    }
    ctx.setTransform(dpr,0,0,dpr,0,0);
    ctx.clearRect(0,0,w,h);
    ctx.textBaseline = 'middle';
    ctx.shadowColor = '#000d';
    ctx.shadowBlur = 3;
    ctx.shadowOffsetY = 1;
    // Smooth only the animated scales. Packet values remain visible in the sidebar.
    let moving = false;
    for (const field of ['yaw','pitch','roll','altitude','horizontalSpeed']) {
      const next = target[field];
      if (!valid(next) || !valid(state[field])) { state[field]=next; continue; }
      const delta = field==='yaw'?signed(next-state[field]):next-state[field];
      if (Math.abs(delta)<.04) state[field] = next;
      else { state[field] += delta*.32; moving = true; }
    }
    heading(ctx,w,state.yaw,bearing,w<770,target.yaw,target.yawRate);
    tape(ctx,w,h,state.horizontalSpeed,true,w<640 || h<345,target.horizontalSpeed);
    if (!target.ground) tape(ctx,w,h,state.altitude,false,w<640 || h<345,target.altitude);
    attitude(ctx,w,h,state.pitch,state.roll);
    if (moving) schedule();
  }
  function schedule() { if (!frame) frame = requestAnimationFrame(paint); }
  new ResizeObserver(schedule).observe(canvas);
  for (const [name,key,active] of [['instrumentsToggle','noHud',false],['insetToggle','noInset',false],['focusToggle','focus',true]]) {
    $(name).onclick = () => {
      const now = $('pilot').classList.toggle(key);
      $(name).setAttribute('aria-pressed',String(active === now));
      if (key==='focus') $(name).title=now?'退出沉浸驾驶':'沉浸驾驶';
      schedule();
    };
  }
  function update(p,mode,reading) {
    // Preserve the full, sharp camera frame. A soft, low-rate colour spill fills letterboxing only.
    if (!$('pilot').hidden && $('screenState').hidden && (p?.id!==state?.id || performance.now()-lastBackdrop>240)) {
      const video = $('screen');
      ambient.drawImage(video,0,0,ambient.canvas.width,ambient.canvas.height);
      lastBackdrop = performance.now();
    }
    // The compass and home arrow share the camera's line of sight when the gimbal pans.
    target = p ? {...p,yaw:wrap(p.yaw+(p.pan||0))} : null;
    if (!p) {
      state = null;
      ctx.clearRect(0,0,canvas.width,canvas.height);
    } else if (state?.id !== p.id) state = {...target};
    const home = homeVector(p);
    bearing = home.bearing;
    text('hudMode',mode || '—');
    text('hudTime',duration(p?.flightSeconds));
    text('hudBattery',unit(p?.battery,'%'));
    $('cellGauge').style.setProperty('--charge',clamp(p?.battery || 0,0,100)+'%');
    $('hudCell').classList.toggle('low',valid(p?.battery) && p.battery < 20);
    text('hudWind',windLabel(p));
    text('hudDestination',p?.reentry?'距续巡点':p?.station?'距换电站':'距起点');
    text('hudHome',unit(home.distance,'m'));
    $('hudBearing').hidden = !valid(bearing) || !valid(p?.yaw);
    $('hudBearing').style.transform='rotate('+signed(bearing-target?.yaw)+'deg)';
    text('hudMotion',p?.ground?'挡位':'升降速');
    text('hudVertical',p?.ground ? (p.brake?'制动':p.gear) : (p?.verticalSpeed>.05?'+':'')+unit(p?.verticalSpeed,'m/s',1));
    text('hudGimbal',unit(valid(p?.cameraPitch)?-p.cameraPitch:p?.gimbal,'°'));
    text('hudTilt',p ? num(p.pitch,1)+'° / '+num(bankDegrees(p.roll),1)+'°' : '—');
    const video = reading ? [reading.priority?'单路优先':null,reading.width+' × '+reading.height,'解码 '+unit(reading.fps,'FPS',1),
      unit(reading.mbps,'Mbps',2),valid(reading.delay)?'P95 '+unit(reading.delay,'ms'):null] : [];
    text('hudStream',video.filter(Boolean).join('   ·   '));
    const lane=p?.corridor;
    const nav=p?.mode==='AUTO' && p.navigation;
    $('hudCorridor').hidden=!lane && !nav && !p?.station && p?.mode!=='EMERGENCY';
    if (nav || p?.station || p?.mode==='EMERGENCY') {
      $('hudCorridor').title=routeHint(p);
      $('hudCorridor').classList.toggle('edge',nav?.phase==='reacquire' || p?.mode==='EMERGENCY');
      const detail=nav?.contact ? ' · 线索距离 '+unit(Math.hypot(nav.contact[0]-p.x,nav.contact[1]-p.z),'m') :
        nav?.phase==='reacquire' ? ' · 目标丢失' : nav ? ' · 已搜索 '+num(nav.visited)+' 区' : '';
      text('hudCorridor',routeHint(p)+detail);
    } else if (lane) {
      const hint=routeHint(p);
      const tag=hint || lane.warning || (lane.transfer ? '转场' : '走廊');
      $('hudCorridor').title=hint || '横向到走廊边界的剩余距离及该点允许的离地高度';
      $('hudCorridor').classList.toggle('edge',!hint && !!lane.warning);
      text('hudCorridor',lane.free || p.station ? hint : tag+'  ·  横向余量 '+unit(Math.max(0,lane.margin),'m')+
        '  ·  离地 '+Number(lane.floor.toFixed(1))+'–'+lane.ceiling+' m');
    }
    schedule();
  }
  return {update};
}
