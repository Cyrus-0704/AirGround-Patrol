import {pilot,middleRecenter} from '/assets/control.js';
import {profiles,qualityOptions} from '/assets/video-quality.js';
import {serviceLabel} from '/assets/stations.js';
import {weatherControl} from '/assets/weather-control.js';
import {instruments,homeVector,bankDegrees} from './hud.js';
import {windLabel} from '/assets/weather.js';
import {visionPanel,labels as events,elapsed,routes} from './vision.js';
import {patrolMap} from './map.js';
import {ids,isGround,missions,rescueIds,UAV_COUNT} from '/assets/fleet.js';
import {missionNames} from '/assets/terrain.js';
import {createFeeds} from './feeds.js';
import {metrics} from './metrics.js';
import {alarmPanel} from './alarms.js';
import {$,all,text,icon,notify,safe,num,unit,drone,time,drawTrend,percentile} from './ui.js';

const modes = {AUTO:'巡航', HOVER:'悬停', MANUAL:'手动', RETURN:'返航', LANDED:'已着陆',
  DIVERT:'前往换电站', SWAP:'换电中', EMERGENCY:'紧急迫降'};
const groundModes = {AUTO:'巡逻', HOVER:'停车', RETURN:'返站', LANDED:'已停靠', EMERGENCY:'紧急停车'};
const shortMission = {forest:'森林',power:'电网',slide:'灾后',wildlife:'动物',rescue:'搜救'};
const locked = s => ['DIVERT','SWAP','EMERGENCY'].includes(s?.mode);
function modeLabel(s) {
  if (!s) return;
  if (s.waitLanding) return '进近让行';
  if (s.launchWait) return '待起飞 '+Math.ceil(s.launchWait)+' s';
  if (s.reentry) return '返回续巡点';
  if (s.plannedSwap && s.mode==='DIVERT') return '错峰返站';
  if (s.mode==='SWAP' && Number.isFinite(s.swapSeconds)) return '换电 '+Math.ceil(s.swapSeconds)+' s';
  if (s.mode==='AUTO' && s.survey?.label) return s.survey.label;
  if (s.mode==='AUTO' && s.navigation) return s.navigation.phase==='reacquire' ? '丢失重搜' : s.navigation.label;
  if (s.ground) return groundModes[s.mode] || modes[s.mode];
  if (s.mode==='LANDED') return ({airport:'已回场',station:'已到站'})[s.landing] || modes.LANDED;
  return modes[s.mode];
}
const offline = () => ({flight:false,compute:false,replay:false,owners:ids.map(()=>''),leases:ids.map(()=>0)});
let count = 0;
const baseURL = (location.protocol === 'https:' ? 'wss://' : 'ws://')+location.host;
let selected = 1, page = 'overview', status = offline(), telemetry = null, lastData = 0, simulationOnly = false;
let channel, video, stopped = false, activeEvent, lastRequest = -Infinity;
let priorityView=0, paused=false;
const records = [], placements = new Map(), traffic = [], trips = [];
let group='all', pendingEvents=0;
const alerts=new Set(), eventRows=new WeakMap();
all('[data-icon]').forEach(i => i.innerHTML = icon(i.dataset.icon));

function send(message) {
  if (channel?.readyState !== 1 || status.replay && message.type !== 'PING') return;
  if (message.type === 'CONTROL' && !status.flight) return;
  if (message.type === 'CONTROL' && locked(pick(message.id)) &&
      ['TAKE_CONTROL','MANUAL_MOVE','AUTO_PATROL','HOVER','RETURN_HOME'].includes(message.cmd)) return;
  channel.send(JSON.stringify(message));
}
// Entering fullscreen during a grant can stall the video or blur the console.
// Let the operator enter fullscreen first if keyboard locking is needed.
const control = pilot(send,() => selected,'remote',() => page==='overview' || page==='pilot',id => !locked(pick(id)) && feeds.fresh(id),
  ()=>page==='pilot'?pick(selected):null,false);
middleRecenter($('screen'),()=>{
  if (page==='pilot' && !locked(pick(selected)) && status.owners?.[selected-1]!=='local')
    control.command('CAMERA_ROTATE');
});
const weather = weatherControl(control);
const hud = instruments();
const vision = visionPanel(inspect);
const alarms = alarmPanel();
const map = patrolMap($('map'),$('miniMap'),select);
const cluster = metrics(send);
const feeds = createFeeds(id => { select(id); navigate('pilot'); },() => selected,id => {
  if ((!priorityView || priorityView===id) && performance.now()-lastRequest > (priorityView?450:1000)) {
    control.command('KEYFRAME',id);
    lastRequest = performance.now();
  }
});
function watch() {
  if (status.flight && !status.replay && page==='overview') send({type:'CONTROL',cmd:'WATCH',id:selected});
}
const qualitySelect=$('pilotQuality');
qualityOptions(qualitySelect);
let pendingQualityUntil=0;
function pilotView(force=false,leaving=false,quality='current') {
  const driving=(status.owners?.indexOf('remote') ?? -1)+1;
  const id=leaving || paused || stopped || !status.flight || status.replay ? 0 :
    page==='pilot' ? selected : driving;
  if (id===priorityView && (!force || !id)) return;
  const previous=priorityView;
  priorityView=id;
  if (id!==previous) {
    lastRequest=-Infinity;
    feeds.focus(id);
  }
  if (!status.replay && (id || previous))
    send({type:'CONTROL',cmd:'PILOT_VIEW',id:id||previous,quality:id ? quality : 'off'});
}
qualitySelect.onchange=()=>{
  pendingQualityUntil=performance.now()+2000;
  pilotView(true,false,qualitySelect.value);
  qualitySelect.blur();
};
function pauseView() {
  paused=true;
  control.release();
  pilotView();
}
function resumeView() {
  if (document.hidden || !paused) return;
  paused=false;
  pilotView(true);
}
window.addEventListener('blur',pauseView);
window.addEventListener('focus',resumeView);
document.addEventListener('visibilitychange',()=>document.hidden?pauseView():resumeView());
setInterval(()=>{ if (priorityView) pilotView(true); },2000);

function pick(id) { return telemetry?.uavs?.find(p => p.id === id); }
function missionFor(id) {
  const task = pick(id)?.mission || telemetry?.mission;
  return task!=='mixed' && missionNames[task] ? task : status.replay && count<=3 ? 'forest' : missions[id-1];
}
function setCount(next) {
  if (!ids.includes(next) || next===count) return;
  count = next;
  $('pilotIds').classList.toggle('fleetGrid',count>UAV_COUNT);
  $('pilotIds').style.setProperty('--airColumns',Math.ceil(UAV_COUNT/2));
  document.querySelector('[data-group=ground]').hidden=count<=UAV_COUNT;
  document.querySelector('[data-group=air]').textContent='空中 '+Math.min(UAV_COUNT,count);
  document.querySelector('[data-group=ground]').textContent='地面 '+Math.max(0,count-UAV_COUNT);
  if(count<=UAV_COUNT && group==='ground') group='all';
  alarms.setCount(count);
  $('vehicleKeys').hidden = count<=3;
  for (const id of ids) {
    $('aircraft'+id).hidden = $('select'+id).hidden = id>count;
  }
  feeds.setCount(count);
  if (selected>count) select(1);
}
function select(id) {
  if (!ids.includes(id) || id>count) return;
  const changed=selected!==id;
  if (changed) control.release();
  selected = id;
  if (changed) watch();
  if ($('aircraft'+id).hidden) {
    group='all';
    $('fleetTask').value='all';
  }
  if (page==='pilot' && !status.replay) pilotView();
  feeds.syncScreen();
  $('openFeed').title=(status.replay?'查看回放 · ':'打开驾驶 · ')+drone(selected);
  renderFlight();
  if (page==='pilot') $('select'+id).scrollIntoView({block:'nearest',inline:'nearest'});
  if (page==='overview') revealDevice(id);
}
function revealDevice(id) {
  const card=$('aircraft'+id), fleet=$('fleet');
  if (card.offsetTop<fleet.scrollTop || card.offsetTop+card.offsetHeight>fleet.scrollTop+fleet.clientHeight)
    fleet.scrollTop=card.offsetTop-(fleet.clientHeight-card.offsetHeight)/2;
}
function navigate(name) {
  if (page === 'pilot' && name !== 'pilot') {
    control.release();
    pilotView(false,true);
  }
  page = name;
  all('main').forEach(main => main.hidden = main.id !== page);
  all('nav button').forEach(btn => {
    btn.classList.toggle('active',btn.dataset.page === page);
    if (btn.dataset.page === page) btn.setAttribute('aria-current','page');
    else btn.removeAttribute('aria-current');
  });
  if (page === 'pilot') {
    pilotView(true);
    if (!priorityView) feeds.syncScreen();
    $('select'+selected).scrollIntoView({block:'nearest',inline:'nearest'});
  }
  if (page==='overview') { watch(); feeds.syncScreen(); renderEvents(); }
  if (page==='alarms') alarms.show();
  renderFlight();
  if (page==='overview') revealDevice(selected);
}
all('[data-page]').forEach(btn => btn.onclick = () => navigate(btn.dataset.page));
window.addEventListener('keydown',e => {
  if (!['overview','pilot'].includes(page) || document.querySelector('dialog[open],[popover]:popover-open') || e.altKey || e.ctrlKey ||
      e.target.closest?.('select,input,textarea')) return;
  const digit = /^(?:Digit|Numpad)(\d)$/.exec(e.code);
  if (!digit || e.repeat || e.metaKey) return;
  const n = Number(digit[1]);
  if (!e.shiftKey || n>=1 && n<=5) select(e.shiftKey ? UAV_COUNT+n : n||10);
});
$('fullscreen').onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch { notify('浏览器未允许全屏'); }
};
function buildFlight() {
  for (const [value,name] of Object.entries(shortMission))
    $('fleetTask').add(new Option(name+'任务',value));
  function filterFleet(){
    $('fleet').scrollTop=0;
    renderFleet();
    if ($('aircraft'+selected).hidden) {
      const first=$('fleet').querySelector('button:not([hidden])');
      if (first) first.click();
    }
  }
  $('fleetTask').onchange=e=>{e.target.blur(); filterFleet();};
  for (const button of all('[data-group]')) button.onclick=()=>{
    group=button.dataset.group;
    filterFleet();
  };
  for (const [button,step] of [['prevFeed',-1],['nextFeed',1]]) $(button).onclick=()=>{
    const visible=ids.filter(id=>id<=count && !$('aircraft'+id).hidden);
    if (!visible.length) return;
    const index=visible.indexOf(selected);
    const next=visible[index<0 ? 0 : (index+step+visible.length)%visible.length];
    select(next);
    map.focus(next);
  };
  for (const id of ids) {
    const btn = document.createElement('button');
    btn.id = 'aircraft'+id;
    btn.className = 'aircraft';
    btn.onclick = () => { select(id); map.focus(id); };
    btn.innerHTML = '<strong>'+icon(isGround(id)?'rover':'drone')+drone(id)+'</strong>'+
      '<span id="task'+id+'"></span><span id="mode'+id+'"></span><b id="power'+id+'"></b>';
    $('fleet').append(btn);
    const picker = document.createElement('button');
    picker.title = drone(id);
    picker.setAttribute('aria-label',drone(id));
    picker.textContent = (isGround(id) ? '车' : '')+drone(id).slice(-2);
    if (isGround(id)) {
      picker.classList.add('car');
      const n=id-UAV_COUNT-1;
      picker.style.setProperty('--row',1+Math.floor(n/3));
      picker.style.setProperty('--col',Math.ceil(UAV_COUNT/2)+1+n%3);
    }
    picker.id = 'select'+id;
    picker.onclick = () => select(id);
    $('pilotIds').append(picker);
  }
  function button(cmd,title,symbol,primary=false) {
    const el = document.createElement('button');
    el.dataset.cmd = cmd;
    if (primary) el.className = 'primary';
    el.innerHTML = '<i>'+icon(symbol)+'</i><span>'+title+'</span>';
    el.onclick = () => {
      const action = el.dataset.cmd;
      if (action === 'TAKE_CONTROL' && page!=='pilot') {
        navigate('pilot');
        return;
      }
      if (action === 'RELEASE_CONTROL') control.release();
      else control.command(action);
      if (action === 'CAPTURE') notify('已请求 '+drone(selected)+' 下一张关键帧');
    };
    return el;
  }
  for (const container of [$('mainControls'),$('pilotControls')]) {
    container.append(button('TAKE_CONTROL','接管','take',true),button('AUTO_PATROL','巡航','route'),
      button('HOVER','悬停','pause'),button('RETURN_HOME','返航','home'));
    if (container.id === 'pilotControls') container.append(button('CAMERA_ROTATE','云台复位','target'));
    container.append(button('CAPTURE','AI 分析','capture'));
  }
  const scene = document.createElement('div');
  scene.className = 'sceneControls';
  $('mainControls').append(scene);
  for (const container of [scene,$('pilotScene')]) {
    container.append(button('SPAWN_SMOKE','烟雾','smoke'),button('SPAWN_FIRE','明火','fire'),
      button('TOGGLE_TOWER','模拟倒塔','tower'),button('TOGGLE_SLIDE','模拟泥石流','mountain'),
      button('CLEAR_EVENT','清除','clear'));
  }
}
function renderFleet() {
  const current=pick(selected), task=$('fleetTask').value;
  let visible=0;
  for (const button of all('[data-group]')) button.setAttribute('aria-pressed',String(button.dataset.group===group));
  for (const id of ids) {
    if (id>count) break;
    const plane=pick(id), mission=missionFor(id), btn=$('aircraft'+id);
    const low=plane?.battery<20, alert=low || alerts.has(id) || plane?.mode==='EMERGENCY';
    btn.hidden=(task!=='all' && task!==mission) ||
      (group==='alert' && !alert || group==='air' && isGround(id) || group==='ground' && !isGround(id));
    if (btn.hidden) continue;
    visible++;
    const info=[drone(id),missionNames[mission],serviceLabel(plane),alerts.has(id)?'有待核实告警':''].filter(Boolean).join(' · ');
    if (btn.title!==info) btn.title=info;
    if (btn.classList.contains('selected')!==(selected===id)) {
      btn.classList.toggle('selected',selected===id);
      btn.setAttribute('aria-pressed',String(selected===id));
    }
    btn.classList.toggle('alert',!!alert);
    $('power'+id).classList.toggle('low',!!low);
    text('task'+id,rescueIds.includes(id) && mission==='rescue'?'分区搜救':shortMission[mission] || '');
    text('mode'+id,plane ? plane.boost && !locked(plane)?'加速中':modeLabel(plane) || plane.mode : '离线');
    text('power'+id,plane ? num(plane.battery)+'%' : '—');
  }
  const filtered=task!=='all'||group!=='all';
  text('fleetCount',filtered?visible+' / '+count:(telemetry?.uavs.length||0)+' / '+count);
  $('prevFeed').disabled=$('nextFeed').disabled=visible<=1;
  $('fleetEmpty').hidden=!!visible;
  $('fleet').hidden=!visible;
  text('vehicleTitle',drone(selected)+' · '+missionNames[missionFor(selected)]);
  text('vehiclePower',current?num(current.battery)+'%':'—');
  $('vehiclePower').classList.toggle('low',current?.battery<20);
  text('vehicleReadings',current ? [modeLabel(current),current.ground ? current.gear+' 挡' : '离地 '+unit(current.altitude,'m'),
    unit(current.horizontalSpeed,'m/s',1)].join(' · ') : '等待遥测');
}
function renderFlight() {
  const current = pick(selected);
  const ground = isGround(selected), mission = missionFor(selected), taskName=missionNames[mission] || '巡检任务';
  const scenery = ['forest','power','slide'].includes(mission);
  text('mission',drone(selected)+' · '+taskName);
  text('localWind',Number.isFinite(current?.windSpeed) ? windLabel(current) : '6 × 6 km');
  const heli=telemetry?.helicopter;
  $('heliStatus').hidden=!heli;
  if (heli) {
    text('heliPhase',heli.label);
    text('heliWater',num(heli.water)+' / '+num(heli.capacity)+' L');
    $('heliStatus').classList.toggle('active',heli.phase!=='standby');
    $('heliStatus').title=heli.task_id || heli.label;
  }
  $('pilotScene').parentElement.hidden = !scenery;
  $('mainControls').querySelector('.sceneControls').hidden = !scenery;
  if ($('airKeys').hidden!==ground) {
    $('pilotIcon').innerHTML=icon(ground?'rover':'drone');
    for (const btn of all('[data-cmd=AUTO_PATROL]')) btn.lastElementChild.textContent=ground?'巡查':'巡航';
    $('airKeys').hidden=ground;
    $('groundKeys').hidden=!ground;
    for (const btn of all('[data-cmd=HOVER],[data-cmd=RETURN_HOME]'))
      btn.lastElementChild.textContent=(ground?groundModes:modes)[btn.dataset.cmd==='HOVER'?'HOVER':'RETURN'];
  }
  vision.update(status,selected,simulationOnly,feeds.fresh);
  weather.update(telemetry?.weather, !status.flight || status.replay);
  if (page==='overview') renderFleet();
  if (!$('select'+selected).classList.contains('selected')) {
    for (const id of ids) {
      $('select'+id).classList.toggle('selected',id===selected);
      $('select'+id).setAttribute('aria-pressed',String(id===selected));
      $('select'+id).title=drone(id)+' · '+missionNames[missionFor(id)];
    }
  }
  map.update(selected,telemetry);
  const owner = status.owners?.[selected-1];
  const driving = owner === 'remote';
  const unavailable=status.flight && !status.replay && selected>status.owners?.length;
  for (const btn of all('[data-cmd]')) {
    const cmd = btn.dataset.cmd;
    const scene = ['SPAWN_SMOKE','SPAWN_FIRE','TOGGLE_TOWER','TOGGLE_SLIDE','CLEAR_EVENT'].includes(cmd);
    if (cmd==='TOGGLE_TOWER') {
      const label=telemetry?.scene?.tower?'复位电塔':'模拟倒塔';
      if(btn.lastElementChild.textContent!==label)btn.lastElementChild.textContent=label;
    }
    if (scene && cmd !== 'CLEAR_EVENT') {
      btn.hidden = cmd === 'TOGGLE_TOWER' ? mission !== 'power' : cmd === 'TOGGLE_SLIDE' ?
        mission !== 'slide' : mission !== 'forest';
    }
    if (['TAKE_CONTROL','RELEASE_CONTROL'].includes(cmd)) {
      const action = driving ? 'RELEASE_CONTROL' : 'TAKE_CONTROL';
      const title = unavailable ? '需重启后台' : driving ? '释放控制' : page!=='pilot' ? '进入驾驶' : locked(current) ? modeLabel(current) : owner ? '本地驾驶中' :
        status.flight && !status.replay && !feeds.fresh(selected) ? '等待新画面' : '远程接管';
      if (btn.dataset.title !== title) {
        btn.dataset.title = title;
        btn.dataset.cmd = action;
        btn.innerHTML = '<i>'+icon('take')+'</i>'+title;
      }
    }
    const preview = btn.dataset.cmd==='TAKE_CONTROL' && page!=='pilot';
    const waiting = !preview && btn.dataset.cmd === 'TAKE_CONTROL' && !feeds.fresh(selected);
    if (['TAKE_CONTROL','RELEASE_CONTROL'].includes(btn.dataset.cmd)) btn.title=unavailable ? '当前后台仅支持 '+status.owners.length+' 台，请重启三端' : waiting ? '等待当前机位实时画面' : '';
    btn.disabled = unavailable || status.replay || !status.flight || !current || waiting ||
      (!preview && !scene && cmd !== 'CAPTURE' && ((!!owner && !driving) || (locked(current) && btn.dataset.cmd!=='RELEASE_CONTROL'))) ||
      (cmd === 'CAPTURE' && (!status.compute || simulationOnly));
    if (cmd === 'CAPTURE') btn.title = simulationOnly ? '请在算力集群切换为真实推理或影子调度' : '将下一张关键帧直送 Qwen';
    btn.classList.toggle('active',!!((cmd === 'SPAWN_SMOKE' && telemetry?.scene?.smoke) ||
      (cmd === 'SPAWN_FIRE' && telemetry?.scene?.fire) ||
      (cmd === 'TOGGLE_TOWER' && telemetry?.scene?.tower) ||
      (cmd === 'TOGGLE_SLIDE' && telemetry?.scene?.slide)));
  }
  text('owner',unavailable ? '旧后台仅支持 '+status.owners.length+' 台' : status.replay ? '回放' : driving ? (feeds.fresh(selected) ? '远程驾驶中' : '图传暂停 · 等待恢复') :
    owner ? '本地驾驶中' : '未接管');
  $('owner').classList.toggle('on',driving);
  text('pilotName',drone(selected));
  text('pilotMission',taskName);
  $('keyboardStatus').hidden = !driving || !!status.replay;
  const flightMode = locked(current) ? modeLabel(current) : current?.takingOff ? '起飞中' : current?.boost ? '手动加速' : modeLabel(current);
  hud.update(current,flightMode,feeds.reading(selected));
  const {distance} = homeVector(current);
  const facts = [
    ['模式',flightMode],['剩余电量',unit(current?.battery,'%')],['换电站',serviceLabel(current)],
    ['换电次数',num(current?.swaps)],ground ? ['挡位',current?.gear] : ['离地高度',unit(current?.altitude,'m',1)],
    ['地速',unit(current?.horizontalSpeed,'m/s',1)],ground ? ['制动',current ? current.brake?'是':'否' : null] : ['升降速',unit(current?.verticalSpeed,'m/s',1)],
    [current?.reentry?'距续巡点':current?.station?'距换电站':'距起点',unit(distance,'m')],[ground?'车身航向':'机身航向',unit(current?.yaw,'°')],['云台俯角',unit(current?.gimbal,'°')],
    ['俯仰 / 横滚',current ? num(current.pitch,1)+'° / '+num(bankDegrees(current.roll),1)+'°' : null],
    ['位置 X / Z',current ? num(current.x)+' / '+num(current.z)+' m' : '—']
  ];
  if (!$('pilotInfo').childElementCount) {
    $('pilotInfo').innerHTML = facts.map((_,i) => '<span id="field'+i+'"></span><b id="fact'+i+'"></b>').join('');
  }
  facts.forEach(([name,value],i) => { text('field'+i,name); text('fact'+i,value ?? '—'); });
}

const reviewKey = e => 'patrol.review.'+JSON.stringify([e.run_id,e.id,e.frame_id]);
const isAlarm = e => ['fire','smoke','both','tower','wire','debris','blocked','person','tiger','bear'].includes(e.event);
function review(e) {
  try { return localStorage.getItem(reviewKey(e)); }
  catch { return null; }
}
function reviewLabel(e) { return review(e) || (e.review || isAlarm(e) ? '待复核' : '—'); }
function updateAlerts() {
  alerts.clear();
  const alarms=records.filter(e=>isAlarm(e) && review(e)!=='误报');
  for (const e of alarms)
    if ((!telemetry || e.run_id===telemetry.run_id) && !review(e)) alerts.add(e.id);
  map.events(alarms);
}
function deferEvents() {
  pendingEvents++;
  $('loadEvents').hidden=false;
  text('loadEvents','新记录 '+pendingEvents);
}
function renderEvents() {
  pendingEvents=0;
  $('loadEvents').hidden=true;
  const filter = $('eventFilter').value;
  const visible = records.filter(e => filter === 'all' || (filter === 'danger' ? isAlarm(e) : reviewLabel(e)==='待复核'));
  text('eventCount',visible.length);
  $('noEvents').hidden = visible.length > 0;
  text('noEvents',records.length ? '暂无符合筛选条件的记录' : '等待模型返回分析结果');
  const list=$('eventList');
  for (const [index,e] of visible.entries()) {
    let row=eventRows.get(e);
    if (!row) {
      row=document.createElement('tr');
      const type = Object.hasOwn(events,e.event) ? e.event : 'unknown';
      const verdict = e.error ? '分析失败' : events[type];
      row.innerHTML = '<td class="number">'+time(e.timestamp)+'</td><td class="number">'+safe(drone(e.id))+
        ' / '+safe(e.frame_id)+'</td><td><span class="tag '+type+'">'+verdict+'</span></td>'+
        '<td><div class="truncate">'+safe(e.error || e.evidence)+'</div></td><td>'+elapsed(e)+'</td>'+
        '<td>'+safe(reviewLabel(e))+'</td><td><button class="plain">查看原图 ↗</button></td>';
      row.onclick=()=>inspect(e);
      eventRows.set(e,row);
    }
    if (list.children[index]!==row) list.insertBefore(row,list.children[index] || null);
  }
  while (list.childElementCount>visible.length) list.lastElementChild.remove();
}
function inspect(e) {
  control.release();
  activeEvent = e;
  const item = placements.get(e.task_id);
  const filtered=e.route==='filtered';
  const details = [
    ['视觉模型',e.model || (status.replay ? '旧录像未标注' : '未上报')],
    ['图像来源',e.source==='H264_IDR'?'H.264 关键帧':'视频画面'],
    ['送检方式',e.manual || e.capture ? '手动送检' : e.manual===false || e.manual===0 ? '自动抽帧' : '录像记录'],
    ['巡检任务',missionNames[e.mission]||'森林巡检'],['机位',drone(e.id)],['采集时间',time(e.timestamp)],['帧号',e.frame_id],
    ['位置 X / Z',e.position ? num(e.position[0])+' / '+num(e.position[2])+' m' : null],
    ...(e.route ? [['处理流程',routes[e.route]]] : []),
    ...(e.dispatch ? [['消防调度','网关已派遣直升机']] : []),
    ...(e.screen_class ? [['初筛类别',e.screen_class]] : []),
    ...(Number.isFinite(e.screen_score) ? [['候选分数',num(e.screen_score,3)]] : []),
    ...(Number.isFinite(e.screen_ms) ? [['初筛耗时',unit(e.screen_ms,'ms')]] : []),
    ['队列等待',unit(e.wait_ms,'ms')],
    ...(filtered ? [] : [
      [e.route?'Qwen 分类':'模型输出',e.error?'—':e.observed||e.event],['优先级',e.priority],
      [e.route?'Qwen 耗时':'请求耗时',unit(e.ms,'ms')],
      ['接口状态',e.http_status?'HTTP '+e.http_status : e.error?'请求失败':'未记录']]),
    ...(Number.isFinite(e.completion_tokens) ? [['输出 token',num(e.completion_tokens)]] : []),
    ['影子调度',item ? 'GPU '+item.gpu+' · '+unit(item.ms,'ms',1) : '—']
  ];
  const content = $('detailContent');
  const verdict=e.error?'分析失败':events[e.event]||'未判定';
  content.innerHTML = '<section class="modelEvidence">'+
    '<div class="evidencePhoto"><div class="empty">无可用图像</div></div>'+
    '<div class="modelVerdict"><small>送检原图 · '+safe(drone(e.id))+' / #'+safe(e.frame_id)+'</small>'+
    '<h3 class="'+(isAlarm(e)||e.error?'alert':filtered?'neutral':e.review?'pending':'')+'">'+safe(verdict)+'</h3><p>'+
    safe(e.error || (e.route?'程序说明 · ':'')+(e.evidence || '未提供说明'))+'</p></div></section><div class="facts">'+
    details.map(([k,v]) => '<span>'+k+'</span><b>'+safe(v)+'</b>').join('')+'</div>';
  if (e.image) {
    const img = new Image();
    img.alt = '送入视觉模型的原始图片';
    img.src = 'data:image/jpeg;base64,'+e.image.replace(/^data:image\/jpeg;base64,/,'');
    content.querySelector('.evidencePhoto').replaceChildren(img);
  }
  if (e.prompt || e.task_id) {
    const reason=document.createElement('details');
    reason.innerHTML='<summary>'+(e.prompt?'查看分析指令与任务编号':'查看任务编号')+'</summary>'+
      (e.prompt ? '<p>'+safe(e.prompt)+'</p>' : '')+'<p>'+safe(e.task_id)+'</p>';
    content.append(reason);
  }
  text('reviewState','复核状态 · '+reviewLabel(e));
  all('[data-review]').forEach(btn => btn.disabled = !!status.replay || filtered);
  $('eventDetail').showModal();
}
$('closeDetail').onclick = () => $('eventDetail').close();
const history=$('historyDialog'), strip=document.querySelector('#overview .events');
const toolbar=strip.querySelector(':scope > .heading');
function reloadEvents() {
  $('eventTable').scrollTop=0;
  renderEvents();
}
$('eventFilter').onchange = $('loadEvents').onclick = reloadEvents;
$('expandEvents').onclick=()=>{
  if (history.open) { history.close(); return; }
  control.release();
  if (pendingEvents) reloadEvents();
  history.append(toolbar,$('eventTable'));
  history.showModal();
  $('expandEvents').querySelector('span').textContent='收起';
};
history.onclose=()=>{
  strip.append(toolbar,$('eventTable'));
  $('expandEvents').querySelector('span').textContent='展开';
  reloadEvents();
};
all('[data-review]').forEach(btn => btn.onclick = () => {
  if (!activeEvent || status.replay) return;
  try { localStorage.setItem(reviewKey(activeEvent),btn.dataset.review); }
  catch { notify('浏览器未允许保存复核记录'); return; }
  eventRows.delete(activeEvent);
  updateAlerts();
  renderEvents();
  $('eventDetail').close();
  notify('已在本机保存复核结果');
});
function setStatus(next) {
  const connected=!status.flight && next.flight;
  status = next;
  if (connected) watch();
  control.update(next);
  pilotView();
  qualitySelect.disabled=!!next.replay || !next.flight;
  $('openFeed').title=(next.replay?'查看回放 · ':'打开驾驶 · ')+drone(selected);
  cluster.status(next);
  $('replay').hidden = !next.replay;
  for (const key of ['flight','compute']) {
    $(key+'Lamp').classList.toggle('on',!!next[key]);
    $(key+'Lamp').title = (key === 'flight' ? '飞行端' : '算力端')+(next[key] ? '已连接' : '离线');
  }
  if (!next.flight && !next.replay) {
    telemetry = null;
    if (lastData) feeds.reset();
    lastData = 0;
  }
  if (!next.compute && !next.replay) {
    simulationOnly = false;
    text('modelStatus','模型待连接');
    $('modelStatus').classList.remove('on');
  }
  renderFlight();
}
function receive(msg) {
  alarms.message(msg);
  vision.message(msg);
  switch (msg.type) {
    case 'REPLAY_RESET':
      if (!status.replay) break;
      if ($('eventDetail').open) $('eventDetail').close();
      telemetry = activeEvent = null;
      lastData = 0;
      simulationOnly = false;
      text('modelStatus','等待回放数据');
      $('modelStatus').classList.remove('on');
      records.length = traffic.length = trips.length = 0;
      updateAlerts();
      placements.clear();
      feeds.reset();
      cluster.reset();
      renderEvents();
      renderFlight();
      break;
    case 'SUPERSEDED':
      stopped = true;
      control.destroy();
      video?.close();
      channel?.close();
      break;
    case 'STATUS': setStatus(msg); break;
    case 'TELEMETRY':
      if (!Array.isArray(msg.uavs)) return;
      if (Array.isArray(msg.rovers)) msg.uavs=msg.uavs.concat(msg.rovers);
      if (status.replay) setCount(msg.uavs.length);
      if (status.owners?.[selected-1]==='remote' && msg.uavs.some(p=>p.id===selected &&
          (locked(p) || p.mode==='LANDED' && pick(selected)?.mode==='MANUAL'))) control.release();
      if (msg.video_quality===qualitySelect.value) pendingQualityUntil=0;
      else if (performance.now()>=pendingQualityUntil && profiles.some(p=>p.key===msg.video_quality))
        qualitySelect.value=msg.video_quality;
      telemetry = msg;
      lastData = performance.now();
      renderFlight();
      break;
    case 'WORLD':
      if (ids.includes(msg.routes?.length) && msg.road?.length && msg.river?.length && msg.base) {
        setCount(msg.routes.length);
        map.world(msg);
      }
      break;
    case 'MODEL':
      $('modelStatus').classList.toggle('on',!!msg.online);
      text('modelStatus',msg.online ? msg.model || '模型在线' : '模型离线');
      cluster.message(msg);
      break;
    case 'PLACEMENT':
      placements.set(msg.task_id,msg);
      if (placements.size > 200) placements.delete(placements.keys().next().value);
      cluster.message(msg);
      break;
    case 'CLUSTER':
      if (simulationOnly!==(msg.mode==='SIMULATION')) {
        simulationOnly=msg.mode==='SIMULATION';
        renderFlight();
      }
      cluster.message(msg);
      break;
    case 'BENCH_AI': cluster.message(msg); break;
    case 'AI': {
      const index = records.findIndex(e => reviewKey(e)===reviewKey(msg));
      if (index !== -1) records.splice(index,1);
      records.unshift(msg);
      if (records.length>100) records.pop();
      updateAlerts();
      if (page!=='overview' || history.open || $('eventDetail').open || $('eventTable').scrollTop ||
          $('eventTable').matches(':hover,:focus-within')) deferEvents();
      else renderEvents();
      break;
    }
    case 'FLIGHT_PONG': {
      const received=Date.now(), elapsed=received-msg.time;
      feeds.clock(msg.time,msg.flight_ms,received);
      if (elapsed >= 0 && elapsed < 10000) {
        trips.push(elapsed);
        if (trips.length>90) trips.shift();
        text('rtt',unit(percentile(trips),'ms'));
      }
      break;
    }
    case 'NOTICE': notify(msg.message); break;
  }
}
function connect() {
  if (stopped) return;
  channel = new WebSocket(baseURL+'/ws');
  channel.onopen = () => {
    $('offline').hidden = true;
    text('networkState','网关在线');
  };
  channel.onmessage = e => {
    let message;
    try { message = JSON.parse(e.data); } catch { return; }
    receive(message);
  };
  channel.onclose = () => {
    trips.length = 0;
    text('rtt','—');
    text('networkState','网关离线');
    text('offline',stopped?'其他窗口已接管，刷新此页可重新连接':'网关连接中断，正在重连');
    $('offline').hidden = false;
    setStatus(offline());
    if (!stopped) setTimeout(connect,1500);
  };
}
function connectVideo() {
  if (stopped) return;
  video = new WebSocket(baseURL+'/video');
  video.binaryType = 'arraybuffer';
  video.onmessage = e => feeds.packet(e.data,status.replay);
  video.onopen = () => {
    watch();
    pilotView(true);
    control.command('KEYFRAME',priorityView || selected);
  };
  video.onclose = () => {
    if (status.owners?.includes('remote')) notify('图传连接中断，已退出远程驾驶');
    control.release();
    feeds.reset();
    if (!stopped) setTimeout(connectVideo,1500);
  };
}
function tick() {
  text('clock',time(Date.now()));
  if (status.flight && !status.replay) send({type:'FLIGHT_PING',time:Date.now()});
  else {
    trips.length = 0;
    text('rtt','—');
  }
  if (lastData && performance.now()-lastData > 3000 && !status.replay) {
    lastData = 0;
    telemetry = null;
    renderFlight();
  }
  const stats = feeds.stats(status.replay);
  traffic.push(stats.mbps);
  if (traffic.length>90) traffic.shift();
  drawTrend($('networkGraph'),traffic);
  cluster.tick({...stats,rtt:percentile(trips)});
}
buildFlight();
setCount(ids.length);
renderEvents();
setStatus(status);
navigate(page);
connect();
connectVideo();
tick();
setInterval(tick,1000);
window.addEventListener('pageshow',event => {
  if (event.persisted) location.reload();
});
window.addEventListener('pagehide',() => {
  pilotView(false,true);
  stopped = true;
  control.destroy();
  channel?.close();
  video?.close();
});
