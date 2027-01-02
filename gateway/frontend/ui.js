export const $ = id => document.getElementById(id);
export const all = query => Array.from(document.querySelectorAll(query));
export const safe = value => String(value ?? '—').replace(/[&<>"']/g, c => ({
  '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
}[c]));
export const num = (value,digits = 0) => Number.isFinite(value) ?
  (Math.abs(value) < .5 * 10**(-digits) ? 0 : value).toLocaleString('en-US',{maximumFractionDigits:digits,minimumFractionDigits:digits}) : '—';
export const unit = (value,suffix,digits = 0) => Number.isFinite(value) ? num(value,digits)+' '+suffix : '—';
export const time = ms => new Date(ms).toLocaleTimeString('zh-CN',{hour12:false});
export {vehicleName as drone} from '../../assets/fleet.js';
export const text = (id,value) => { if ($(id).textContent !== String(value)) $(id).textContent = value; };
const symbols = {
  gauges:'M3 18a10 10 0 1 1 18 0H3zM12 14l5-6M6 12H4m4-5L7 6m5 1V4m6 8h2',
  focus:'M3 4h18v16H3zM15 4v16M6 8l6 8M6 16l6-8',
  timer:'M5 14a7 7 0 1 0 14 0a7 7 0 1 0-14 0M9 2h6m-3 5V3m0 11 3-3M17 8l2-2',
  north:'M12 2 4 21l8-4 8 4z',
  compare:'M3 5h7v14H3zm11 4h7v10h-7zM1 22h22',
  keyboard:'M2 5h20v14H2zM5 9h1m3 0h1m3 0h1m3 0h1M5 12h1m3 0h1m3 0h1m3 0h1M8 15h8',
  wind:'M2 8h9a3 3 0 1 0-3-3M2 12h17a3 3 0 1 0-3-3M4 16h9a3 3 0 1 1-3 3',
  tower:'M12 2 5 22m7-20 7 20M3 8h18M1 13h22M7 22l9-9m1 9-9-9M3 8v2m18-2v2',
  mountain:'M2 20 9 7l4 7 4-9 6 15H2zM8 10l2 2 1-1M15 10l2 2 2-2',
  map:'M3 5l6-2 6 2 6-2v16l-6 2-6-2-6 2zM9 3v16m6-14v16',
  pilot:'M12 2v4m0 12v4M2 12h4m12 0h4M4 12a8 8 0 1 0 16 0a8 8 0 1 0-16 0M10 12a2 2 0 1 0 4 0a2 2 0 1 0-4 0',
  cpu:'M5 5h14v14H5zM9 9h6v6H9zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3',
  chart:'M3 3v18h18M7 17v-6m5 6V5m5 12v-9',
  expand:'M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6',
  drone:'M9 10L5 6m10 4 4-4M9 14l-4 4m10-4 4 4M9 9h6v6H9zM2 5a3 3 0 1 0 6 0a3 3 0 1 0-6 0M16 5a3 3 0 1 0 6 0a3 3 0 1 0-6 0M2 19a3 3 0 1 0 6 0a3 3 0 1 0-6 0M16 19a3 3 0 1 0 6 0a3 3 0 1 0-6 0',
  rover:'M3 11h18v7H3zM5 11l2-5h10l2 5M5 18v2h3v-2m8 0v2h3v-2M6 14h2m8 0h2',
  video:'M3 5h13v14H3zM16 10l6-3v10l-6-3',
  layers:'M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5',
  target:'M4 12a8 8 0 1 0 16 0a8 8 0 1 0-16 0M12 1v5m0 12v5M1 12h5m12 0h5',
  route:'M4 17a2 2 0 1 0 0 4a2 2 0 1 0 0-4M6 19h10a3.5 3.5 0 0 0 0-7H8a3.5 3.5 0 0 1 0-7h9M17 5a2 2 0 1 0 4 0a2 2 0 1 0-4 0',
  events:'M6 3h12v18H6zM9 8h6m-6 4h6m-6 4h3',
  sliders:'M3 7h5m4 0h9M3 17h10m4 0h4M8 4h4v6H8zm5 10h4v6h-4z',
  grid:'M3 3h7v7H3zm11 0h7v7h-7zM3 14h7v7H3zm11 0h7v7h-7z',
  save:'M12 2v13l-5-5m5 5 5-5M4 15v6h16v-6',
  take:'M2 11l19-8-8 19-3-8zM10 14l11-11',
  home:'M3 11l9-8 9 8M5 10v11h14V10M10 21v-7h4v7',
  pause:'M8 5v14m8-14v14',
  smoke:'M3 8h11a3 3 0 1 0-3-3M2 12h17a3 3 0 1 0-3-3M4 16h9a3 3 0 1 1-3 3',
  fire:'M13 2c1 7-8 6-8 13a7 7 0 1 0 14 0c0-4-2-7-3-8 0 2-1 3-2 3 1-4-1-8-1-8z',
  capture:'M3 9V4h5m8 0h5v5M3 15v5h5m8 0h5v-5M8 12a4 4 0 1 0 8 0a4 4 0 1 0-8 0',
  clear:'M5 5l14 14M5 19 19 5'
};
export function icon(name) {
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+symbols[name]+'"/></svg>';
}
let toastTimer;
export function notify(message) {
  text('toast',message);
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; },3200);
}
export function percentile(values, p = .95) {
  if (!values.length) return null;
  return [...values].sort((a,b) => a-b)[Math.ceil(values.length*p)-1];
}
export function metric(label,value) {
  return '<div class="metricline"><span>'+safe(label)+'</span><b>'+safe(value)+'</b></div>';
}
export function kpi(label,value,suffix='') {
  return '<div class="kpi"><span>'+safe(label)+'</span><b>'+safe(value)+'<em>'+safe(suffix)+'</em></b></div>';
}
export function drawTrend(canvas,data,color='#4cdebb') {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return;
  const ratio = Math.min(window.devicePixelRatio || 1,2);
  canvas.width = Math.round(w * ratio);
  canvas.height = Math.round(h * ratio);
  const ctx = canvas.getContext('2d');
  ctx.scale(ratio,ratio);
  ctx.strokeStyle = '#ffffff22';
  ctx.setLineDash([2,3]);
  for (const y of [.15,.5,.85]) {
    ctx.beginPath();
    ctx.moveTo(0,y*h);
    ctx.lineTo(w,y*h);
    ctx.stroke();
  }
  const values = data.filter(Number.isFinite);
  if (values.length < 2) return;
  const maximum = Math.max(...values, .1);
  const x = i => i*(w-5)/(data.length-1);
  const y = n => h-3 - n/maximum*(h-8);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.lineJoin = 'round';
  ctx.setLineDash([]);
  const gradient = ctx.createLinearGradient(0,0,0,h);
  gradient.addColorStop(0,color+'54');
  gradient.addColorStop(.7,color+'15');
  gradient.addColorStop(1,color+'01');
  ctx.fillStyle = gradient;
  let start = 0;
  data.forEach((d,i) => {
    if (!Number.isFinite(d)) { start = i+1; return; }
    if (i === start) { ctx.beginPath(); ctx.moveTo(x(i),y(d)); }
    else ctx.lineTo(x(i),y(d));
    if (!Number.isFinite(data[i+1])) {
      ctx.stroke();
      ctx.lineTo(x(i),h);
      ctx.lineTo(x(start),h);
      ctx.fill();
    }
  });
  if (Number.isFinite(data.at(-1))) {
    const endX = x(data.length-1), endY = y(data.at(-1));
    ctx.beginPath();
    ctx.arc(endX,endY,3.2,0,Math.PI*2);
    ctx.fillStyle = color;
    ctx.fill();
  }
}
