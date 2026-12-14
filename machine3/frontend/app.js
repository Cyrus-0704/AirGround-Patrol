import {pilot} from '/assets/control.js';
import {weatherControl} from '/assets/weather-control.js';
import {instruments,homeVector,bankDegrees} from './hud.js';
import {visionPanel} from './vision.js';
import {patrolMap,colors} from './map.js';
import {missionNames} from '/assets/terrain.js';
import {createFeeds} from './feeds.js';
import {metrics} from './metrics.js';
import {$,all,text,icon,notify,safe,num,unit,drone,time,drawTrend,percentile} from './ui.js';

const ids = [1,2,3];
const modes = {AUTO:'巡航', HOVER:'悬停', MANUAL:'手动', RETURN:'返航', LANDED:'已着陆'};
const modeLabel = s => s?.mode==='LANDED' && s.landing==='airport' ? '已回场' : modes[s?.mode];
const events = {normal:'正常',fog:'云雾',smoke:'疑似烟雾',fire:'疑似明火',both:'疑似烟火',unknown:'未判定',
  tower:'疑似杆塔倾斜',wire:'疑似导线异常',debris:'疑似泥石流堆积',blocked:'疑似道路阻断'};
const offline = () => ({flight:false,compute:false,replay:false,owners:['','',''],leases:[0,0,0]});
const baseURL = (location.protocol === 'https:' ? 'wss://' : 'ws://')+location.host;
let selected = 1, page = 'overview', status = offline(), telemetry = null, lastData = 0, simulationOnly = false;
let channel, video, stopped = false, activeEvent, lastRequest = 0;
const records = [], placements = new Map(), traffic = [], trips = [];
all('[data-icon]').forEach(i => i.innerHTML = icon(i.dataset.icon));

function send(message) {
  if (channel?.readyState !== 1 || status.replay && message.type !== 'PING') return;
  if (message.type === 'CONTROL' && !status.flight) return;
  channel.send(JSON.stringify(message));
}
const control = pilot(send,() => selected,'remote',() => page==='overview' || page==='pilot',id => feeds.fresh(id),
  ()=>page==='pilot'?pick(selected):null);
const weather = weatherControl(control);
const hud = instruments();
const vision = visionPanel(inspect);
$('mission').onchange = e => {
  control.command('SET_MISSION',selected,{mission:e.target.value});
  e.target.blur();
};
const map = patrolMap($('map'),$('miniMap'),select);
const cluster = metrics(send);
const feeds = createFeeds(id => { select(id); navigate('pilot'); },() => selected,() => {
  if (performance.now()-lastRequest > 1000) {
    control.command('KEYFRAME');
    lastRequest = performance.now();
  }
});

function pick(id) { return telemetry?.uavs?.find(p => p.id === id); }
function select(id) {
  if (selected !== id) control.release();
  selected = id;
  feeds.syncScreen();
  renderFlight();
}
function navigate(name) {
  if (page === 'pilot' && name !== 'pilot') control.release();
  page = name;
  all('main').forEach(main => main.hidden = main.id !== page);
  all('nav button').forEach(btn => {
    btn.classList.toggle('active',btn.dataset.page === page);
    if (btn.dataset.page === page) btn.setAttribute('aria-current','page');
    else btn.removeAttribute('aria-current');
  });
  if (page === 'pilot') feeds.syncScreen();
  renderFlight();
}
all('[data-page]').forEach(btn => btn.onclick = () => navigate(btn.dataset.page));
window.addEventListener('keydown',e => {
  if (!['overview','pilot'].includes(page) || document.querySelector('dialog[open],[popover]:popover-open') || e.altKey || e.ctrlKey ||
      e.target.closest?.('select,input,textarea')) return;
  const id = Number(e.key);
  if (ids.includes(id)) select(id);
});
$('fullscreen').onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch { notify('浏览器未允许全屏'); }
};
function buildFlight() {
  for (const id of ids) {
    const btn = document.createElement('button');
    btn.id = 'aircraft'+id;
    btn.className = 'aircraft';
    btn.style.setProperty('--uav',colors[id-1]);
    btn.onclick = () => { select(id); map.focus(id); };
    btn.innerHTML = '<span class="name"><strong>'+icon('drone')+drone(id)+'</strong><small id="mode'+id+'"></small></span>'+
      '<span class="readings">'+['离地高度','地速','剩余电量'].map((label,i) =>
        '<span><small>'+label+'</small><span><b id="read'+id+i+'">—</b><em>'+['m','m/s','%'][i]+'</em></span></span>').join('')+'</span>'+
      '<span class="chargeBar"><span id="charge'+id+'"></span></span>';
    $('fleet').append(btn);
    const picker = document.createElement('button');
    picker.textContent = drone(id);
    picker.id = 'select'+id;
    picker.onclick = () => select(id);
    $('pilotIds').append(picker);
  }
  function button(cmd,title,symbol,primary=false) {
    const el = document.createElement('button');
    el.dataset.cmd = cmd;
    if (primary) el.className = 'primary';
    el.innerHTML = '<i>'+icon(symbol)+'</i>'+title;
    el.onclick = () => {
      const action = el.dataset.cmd;
      if (action === 'TAKE_CONTROL') navigate('pilot');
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
      button('TOGGLE_TOWER','模拟杆塔倾斜','tower'),button('TOGGLE_SLIDE','模拟泥石流','mountain'),
      button('CLEAR_EVENT','清除','clear'));
  }
}
function renderFlight() {
  const live = telemetry?.uavs || [], current = pick(selected);
  vision.update(status,selected,simulationOnly,feeds.fresh);
  weather.update(telemetry?.weather, !status.flight || status.replay);
  text('fleetCount',live.length+' / 3');
  $('fleetCount').classList.toggle('on',live.length>0);
  for (const id of ids) {
    const plane = pick(id);
    $('aircraft'+id).classList.toggle('selected',id===selected);
    $('aircraft'+id).setAttribute('aria-pressed',String(id===selected));
    $('select'+id).classList.toggle('selected',id===selected);
    $('select'+id).setAttribute('aria-pressed',String(id===selected));
    $('mode'+id).classList.toggle('live',!!plane);
    text('mode'+id,plane ? plane.boost?'加速中':modeLabel(plane) || plane.mode : '离线');
    text('read'+id+'0',num(plane?.altitude));
    text('read'+id+'1',num(plane?.horizontalSpeed,1));
    text('read'+id+'2',num(plane?.battery));
    $('charge'+id).style.width = Math.min(100,Math.max(0,plane?.battery || 0))+'%';
    $('charge'+id).classList.toggle('low',plane?.battery < 20);
  }
  map.update(selected,telemetry);
  const owner = status.owners?.[selected-1];
  const driving = owner === 'remote';
  for (const btn of all('[data-cmd]')) {
    const cmd = btn.dataset.cmd;
    const scene = ['SPAWN_SMOKE','SPAWN_FIRE','TOGGLE_TOWER','TOGGLE_SLIDE','CLEAR_EVENT'].includes(cmd);
    const mission = telemetry?.mission || 'forest';
    if (scene && cmd !== 'CLEAR_EVENT') {
      btn.hidden = cmd === 'TOGGLE_TOWER' ? mission !== 'power' : cmd === 'TOGGLE_SLIDE' ?
        mission !== 'slide' : mission !== 'forest';
    }
    if (['TAKE_CONTROL','RELEASE_CONTROL'].includes(cmd)) {
      const action = driving ? 'RELEASE_CONTROL' : 'TAKE_CONTROL';
      const title = driving ? '释放控制' : owner ? '本地驾驶中' :
        status.flight && !status.replay && !feeds.fresh(selected) ? '等待图传' : '远程接管';
      if (btn.dataset.title !== title) {
        btn.dataset.title = title;
        btn.dataset.cmd = action;
        btn.innerHTML = '<i>'+icon('take')+'</i>'+title;
      }
    }
    const waiting = btn.dataset.cmd === 'TAKE_CONTROL' && !feeds.fresh(selected);
    if (['TAKE_CONTROL','RELEASE_CONTROL'].includes(btn.dataset.cmd)) btn.title=waiting ? '等待当前机位实时画面' : '';
    btn.disabled = status.replay || !status.flight || !current || waiting ||
      (!scene && !!owner && !driving && cmd !== 'CAPTURE') || (cmd === 'CAPTURE' && (!status.compute || simulationOnly));
    if (cmd === 'CAPTURE') btn.title = simulationOnly ? '请在算力集群切换为真实推理或影子调度' : '分析下一张机载关键帧';
    btn.classList.toggle('active',!!((cmd === 'SPAWN_SMOKE' && telemetry?.scene?.smoke) ||
      (cmd === 'SPAWN_FIRE' && telemetry?.scene?.fire) ||
      (cmd === 'TOGGLE_TOWER' && telemetry?.scene?.tower) ||
      (cmd === 'TOGGLE_SLIDE' && telemetry?.scene?.slide)));
  }
  text('owner',status.replay ? '回放' : driving ? (feeds.fresh(selected) ? '远程驾驶中' : '图传暂停 · 等待恢复') :
    owner ? '本地驾驶中' : '未接管');
  $('owner').classList.toggle('on',driving);
  text('pilotName',drone(selected));
  text('pilotMission',missionNames[telemetry?.mission] || '巡检任务');
  $('keyboardStatus').hidden = !driving || !!status.replay;
  const flightMode = current?.takingOff ? '起飞中' : current?.boost ? '手动加速' : modeLabel(current);
  hud.update(current,flightMode,feeds.reading(selected));
  const {distance} = homeVector(current);
  const facts = [
    ['模式',flightMode],['剩余电量',unit(current?.battery,'%')],['离地高度',unit(current?.altitude,'m',1)],
    ['地速',unit(current?.horizontalSpeed,'m/s',1)],['升降速',unit(current?.verticalSpeed,'m/s',1)],
    ['距起点',unit(distance,'m')],['机身航向',unit(current?.yaw,'°')],['云台俯角',unit(current?.gimbal,'°')],
    ['俯仰 / 横滚',current ? num(current.pitch,1)+'° / '+num(bankDegrees(current.roll),1)+'°' : null],
    ['位置 X / Z',current ? num(current.x)+' / '+num(current.z)+' m' : '—']
  ];
  if (!$('pilotInfo').childElementCount) {
    $('pilotInfo').innerHTML = facts.map(([k],i) => '<span>'+k+'</span><b id="fact'+i+'"></b>').join('');
  }
  facts.forEach(([,value],i) => text('fact'+i,value ?? '—'));
}

const reviewKey = e => 'patrol.review.'+JSON.stringify([e.run_id,e.id,e.frame_id]);
const isAlarm = e => ['fire','smoke','both','tower','wire','debris','blocked'].includes(e.event);
function review(e) {
  try { return localStorage.getItem(reviewKey(e)); }
  catch { return null; }
}
function reviewLabel(e) { return review(e) || (e.review || isAlarm(e) ? '待复核' : '—'); }
function renderEvents() {
  const filter = $('eventFilter').value;
  const visible = records.filter(e => filter === 'all' || (filter === 'danger' ? isAlarm(e) : reviewLabel(e)==='待复核'));
  text('eventCount',visible.length);
  $('noEvents').hidden = visible.length > 0;
  text('noEvents',records.length ? '暂无符合筛选条件的记录' : '等待模型返回分析结果');
  $('eventList').replaceChildren();
  for (const e of visible) {
    const row = document.createElement('tr');
    const type = Object.hasOwn(events,e.event) ? e.event : 'unknown';
    const verdict = e.error ? '分析失败' : events[type];
    row.innerHTML = '<td class="number">'+time(e.timestamp)+'</td><td class="number">'+safe(drone(e.id))+
      ' / '+safe(e.frame_id)+'</td><td><span class="tag '+type+'">'+verdict+'</span></td>'+
      '<td><div class="truncate">'+safe(e.error || e.evidence)+'</div></td><td>'+unit(e.ms,'ms')+'</td>'+
      '<td>'+safe(reviewLabel(e))+'</td><td><button class="plain">查看原图 ↗</button></td>';
    row.onclick = () => inspect(e);
    $('eventList').append(row);
  }
  map.events(records.filter(e => isAlarm(e) && review(e)!=='误报'));
}
function inspect(e) {
  control.release();
  activeEvent = e;
  const item = placements.get(e.task_id);
  const details = [
    ['视觉模型',e.model || (status.replay ? '旧录像未标注' : '未上报')],
    ['图像来源',e.source==='H264_IDR'?'机载 H.264 关键帧':'机载画面'],
    ['送检方式',e.manual || e.capture ? '手动送检' : e.manual===false || e.manual===0 ? '自动抽帧' : '录像记录'],
    ['巡检任务',missionNames[e.mission]||'森林巡检'],['机位',drone(e.id)],['采集时间',time(e.timestamp)],['帧号',e.frame_id],
    ['位置 X / Z',e.position ? num(e.position[0])+' / '+num(e.position[2])+' m' : null],
    ['模型输出',e.error?'—':e.observed||e.event],['优先级',e.priority],
    ['队列等待',unit(e.wait_ms,'ms')],['请求耗时',unit(e.ms,'ms')],
    ['接口状态',e.http_status?'HTTP '+e.http_status : e.error?'请求失败':'未记录'],
    ['影子调度',item ? 'GPU '+item.gpu+' · '+unit(item.ms,'ms',1) : '—']
  ];
  const content = $('detailContent');
  const verdict=e.error?'分析失败':events[e.event]||'未判定';
  content.innerHTML = '<section class="modelEvidence">'+
    '<div class="evidencePhoto"><div class="empty">无可用图像</div></div>'+
    '<div class="modelVerdict"><small>送检原图 · '+safe(drone(e.id))+' / #'+safe(e.frame_id)+'</small>'+
    '<h3 class="'+(isAlarm(e)||e.error?'alert':'')+'">'+safe(verdict)+'</h3><p>'+
    safe(e.error || e.evidence || '模型未返回视觉依据')+'</p></div></section><div class="facts">'+
    details.map(([k,v]) => '<span>'+k+'</span><b>'+safe(v)+'</b>').join('')+'</div>';
  if (e.image) {
    const img = new Image();
    img.alt = '送入视觉模型的原始图片';
    img.src = 'data:image/jpeg;base64,'+e.image.replace(/^data:image\/jpeg;base64,/,'');
    content.querySelector('.evidencePhoto').replaceChildren(img);
  }
  if (e.prompt) {
    const reason=document.createElement('details');
    reason.innerHTML='<summary>查看分析指令与任务编号</summary><p>'+safe(e.prompt)+'</p><p>'+safe(e.task_id)+'</p>';
    content.append(reason);
  }
  text('reviewState','复核状态 · '+reviewLabel(e));
  all('[data-review]').forEach(btn => btn.disabled = !!status.replay);
  $('eventDetail').showModal();
}
$('closeDetail').onclick = () => $('eventDetail').close();
$('eventFilter').onchange = renderEvents;
all('[data-review]').forEach(btn => btn.onclick = () => {
  if (!activeEvent || status.replay) return;
  try { localStorage.setItem(reviewKey(activeEvent),btn.dataset.review); }
  catch { notify('浏览器未允许保存复核记录'); return; }
  renderEvents();
  $('eventDetail').close();
  notify('已在本机保存复核结果');
});
function setStatus(next) {
  status = next;
  control.update(next);
  cluster.status(next);
  $('replay').hidden = !next.replay;
  $('mission').disabled = !next.flight || next.replay;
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
        if(status.owners?.[selected-1]==='remote' && pick(selected)?.mode==='MANUAL' &&
           msg.uavs.some(p=>p.id===selected && p.mode==='LANDED')) control.release();
      telemetry = msg;
      if (msg.mission && document.activeElement !== $('mission')) $('mission').value = msg.mission;
      lastData = performance.now();
      renderFlight();
      break;
    case 'WORLD':
      if (msg.routes?.length === 3 && msg.road?.length && msg.river?.length && msg.base) map.world(msg);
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
      simulationOnly=msg.mode==='SIMULATION';
      renderFlight();
      cluster.message(msg);
      break;
    case 'BENCH_AI': cluster.message(msg); break;
    case 'AI': {
      const index = records.findIndex(e => reviewKey(e)===reviewKey(msg));
      if (index !== -1) records.splice(index,1);
      records.unshift(msg);
      if (records.length>100) records.pop();
      renderEvents();
      break;
    }
    case 'FLIGHT_PONG': {
      const elapsed = Date.now()-msg.time;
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
  video.onmessage = e => feeds.packet(e.data);
  video.onopen = () => control.command('KEYFRAME');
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
  stopped = true;
  control.destroy();
  channel?.close();
  video?.close();
});
