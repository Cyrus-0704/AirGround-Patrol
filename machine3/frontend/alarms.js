import {$,text,time,drone} from './ui.js';
import {labels} from './vision.js';
import {missionNames} from '../../assets/terrain.js';
import {ids,isGround} from '../../assets/fleet.js';

const title = e => Object.hasOwn(labels,e.event) ? labels[e.event] : '待核实事件';
const clock = ms => Number.isFinite(ms) ? time(ms) : '—';
const date = ms => Number.isFinite(ms) ? new Date(ms).toLocaleDateString('zh-CN')+' '+clock(ms) : '—';
const degrees = (v,positive,negative) => Math.abs(v).toFixed(5)+'° '+(v>=0?positive:negative);
const photo = e => typeof e.image==='string' && e.image ? 'data:image/jpeg;base64,'+e.image.replace(/^data:image\/jpeg;base64,/,'') : '';

export function alarmPanel() {
  const records=new Map(), notes=new Map();
  const list=$('alarmRows'), mission=$('alarmMission'), vehicle=$('alarmVehicle');
  const box=$('alarmLightbox'), full=box.querySelector('img');
  let run, selected;
  for (const [id,name] of Object.entries(missionNames))
    if (id!=='mixed') mission.add(new Option(name,id));
  const types=['无人机','无人车'].map(label=>{
    const section=document.createElement('optgroup');
    section.label=label;
    vehicle.append(section);
    return section;
  });
  for (const id of ids) types[Number(isGround(id))].append(new Option(drone(id),id));

  function describe(item) {
    const note=item.note;
    const content=typeof note?.description==='string'?note.description.trim():'';
    const valid=content && !/^(null|undefined|\[object Object\]|[\[{]|\x60\x60\x60)/i.test(content);
    const generated=valid && note.source==='model';
    text('alarmSource',generated?'Qwen 生成':note?'备用说明':'初步研判');
    $('alarmSource').classList.toggle('generated',!!generated);
    text('alarmDescription',valid?content:item.first.evidence||'暂无可用说明');
  }
  function showRecord(item) {
    if (selected===item) return;
    selected?.row.setAttribute('aria-pressed','false');
    selected=item;
    $('alarmRecord').hidden=!item;
    $('alarmBlank').hidden=!!item;
    if (!item) {
      $('alarmImage').removeAttribute('src');
      return;
    }
    item.row.setAttribute('aria-pressed','true');
    const e=item.first;
    text('alarmTitle',title(e));
    text('alarmLevel',e.priority||'待核实');
    $('alarmLevel').dataset.level=e.priority||'';
    text('alarmTask',[missionNames[e.mission],drone(e.id)].filter(Boolean).join(' · '));
    text('alarmFrame','首次发现 · 第 '+e.frame_id+' 帧');
    const src=photo(e);
    $('alarmPhoto').hidden=!src;
    $('alarmNoImage').hidden=!!src;
    if (src) $('alarmImage').src=src;
    const measured=e.location_source==='sighting';
    text('alarmLocation',measured?'目标估计点':'拍摄机位');
    const p=e.incident_point || (measured?e.contact:e.position && [e.position[0],e.position[2]]);
    text('alarmPoint',Array.isArray(p) && p.length===2 && p.every(Number.isFinite)
      ? 'X '+p[0].toFixed(1)+' m　 Z '+p[1].toFixed(1)+' m' : '暂无坐标');
    text('alarmLatLng',Number.isFinite(e.latitude) && Number.isFinite(e.longitude)
      ? degrees(e.latitude,'N','S')+'　'+degrees(e.longitude,'E','W') : '未提供经纬度');
    text('alarmFirst',date(e.timestamp));
    text('alarmLast',date(item.last));
    text('alarmHits',item.hits+' 次');
    describe(item);
    $('alarmRecord').parentElement.scrollTop=0;
  }
  function filter() {
    let total=0;
    for (const {row,first:e,devices} of records.values()) {
      row.hidden=(mission.value!=='all' && mission.value!==e.mission)
        || (vehicle.value!=='all' && !devices.has(Number(vehicle.value)));
      if(!row.hidden) total++;
    }
    text('alarmCount',total===records.size?total:total+' / '+records.size);
    $('alarmEmpty').hidden=!!total;
    text('alarmEmpty',records.size?'没有符合筛选条件的告警':'等待巡检设备上报告警');
    if (!selected || selected.row.hidden) showRecord(records.get(list.querySelector('button:not([hidden])')?.dataset.key));
  }
  function clear(next) {
    run=next;
    if (box.open) box.close();
    records.clear();
    notes.clear();
    list.replaceChildren();
    mission.value=vehicle.value='all';
    $('alarmBadge').hidden=true;
    showRecord(null);
    filter();
  }
  function add(e) {
    if (!e.incident_id || !e.task_id || (run && e.run_id!==run)) return;
    run ||= e.run_id;
    const id=String(e.incident_id);
    const old=records.get(id);
    if (old) {
      // A later observation must not relabel the photo or replace its explanation.
      if(old.devices.get(e.id)===e.task_id || old.first.task_id===e.task_id) return;
      const newCamera=!old.devices.has(e.id);
      old.devices.set(e.id,e.task_id);
      old.last=Math.max(old.last,e.timestamp);
      old.hits++;
      old.row.querySelector('small').textContent=old.hits+' 次';
      if(old===selected) {
        text('alarmLast',date(old.last));
        text('alarmHits',old.hits+' 次');
      }
      if(newCamera && vehicle.value===String(e.id) && !$('alarms').hidden) filter();
      return;
    }
    const row=document.createElement('button');
    row.type='button';
    row.dataset.key=id;
    row.dataset.level=e.priority||'';
    row.setAttribute('aria-pressed','false');
    row.innerHTML='<img alt="" loading="lazy"><strong></strong><time></time><span></span><small>1 次</small>';
    if (e.image) row.firstChild.src=photo(e);
    row.querySelector('strong').textContent=title(e);
    row.querySelector('time').textContent=clock(e.timestamp);
    row.querySelector('span').textContent=[drone(e.id),missionNames[e.mission]].filter(Boolean).join(' · ');
    const note=notes.get(id);
    const item={row,first:e,hits:1,last:e.timestamp,devices:new Map([[e.id,e.task_id]]),
      note:note?.task_id===e.task_id?note:null};
    notes.delete(id);
    records.set(id,item);
    let next=list.firstElementChild;
    while(next && records.get(next.dataset.key).first.timestamp>e.timestamp) next=next.nextElementSibling;
    list.insertBefore(row,next);
    row.onclick=()=>showRecord(item);
    text('alarmBadge',records.size>99?'99+':records.size);
    $('alarmBadge').hidden=false;
    if (!$('alarms').hidden) filter();
  }
  mission.onchange=vehicle.onchange=()=>{list.scrollTop=0;showRecord(null);filter();};
  $('alarmPhoto').onclick=()=>{
    if(!selected) return;
    const e=selected.first;
    text('alarmImageTitle',title(e)+' · '+drone(e.id)+' · #'+e.frame_id+' · '+clock(e.timestamp));
    full.src=photo(e);
    box.showModal();
  };
  $('alarmClose').onclick=()=>box.close();
  box.onclose=()=>full.removeAttribute('src');
  return {
    setCount(count) {
      for (const option of vehicle.options) option.hidden=Number(option.value)>count;
      for (const section of types) section.hidden=!section.querySelector('option:not([hidden])');
      if (Number(vehicle.value)>count) vehicle.value='all';
    },
    show() {
      filter();
      selected?.row.scrollIntoView({block:'nearest'});
    },
    message(msg) {
      if(msg.type==='REPLAY_RESET') clear(null);
      if(msg.type==='TELEMETRY' && msg.run_id && run!==msg.run_id) clear(msg.run_id);
      if(msg.type==='AI') add(msg);
      if(msg.type!=='ALERT_NOTE' || !msg.incident_id || !msg.task_id || (run && msg.run_id && msg.run_id!==run)) return;
      const id=String(msg.incident_id);
      const item=records.get(id);
      if(!item) {
        if(notes.size>=100) notes.delete(notes.keys().next().value);
        notes.set(id,msg);
      } else if(item.first.task_id===msg.task_id) {
        item.note=msg;
        if(item===selected) describe(item);
      }
    }
  };
}
