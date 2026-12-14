import {drone, time, unit, icon} from './ui.js';

const labels = {
  normal:'未见异常', fog:'云雾', smoke:'疑似烟雾', fire:'疑似明火', both:'疑似烟火',
  tower:'疑似杆塔倾斜', wire:'疑似导线异常', debris:'疑似泥石流堆积', blocked:'疑似道路阻断',
  unknown:'未判定'
};
const phases = {requested:'等待取帧', sampled:'已取帧', queued:'排队中', inferencing:'推理中',
  completed:'等待结果', failed:'分析失败', skipped:'已跳过'};
const channels = [1,2,3];
const key = item => item.task_id || JSON.stringify([item.run_id,item.id,item.frame_id]);
const manual = item => item?.manual || item?.capture;
const mark = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">'+
  '<path d="M3 9V5a2 2 0 0 1 2-2h4m6 0h4a2 2 0 0 1 2 2v4M3 15v4a2 2 0 0 0 2 2h4m6 0h4a2 2 0 0 0 2-2v-4"/>'+
  '<path d="M5 12q7-10 14 0-7 10-14 0Z"/><circle cx="12" cy="12" r="1.8" fill="currentColor"/></svg>';

function title(item) {
  if (!item) return '';
  if (item.error) return '分析失败';
  return labels[item.event] || '未判定';
}
function tone(item) {
  if (!item) return 'idle';
  if (item.error || item.event === 'unknown') return 'warning';
  if (item.event === 'normal' || item.event === 'fog') return 'ok';
  return ['fire','both'].includes(item.event) ? 'danger' : 'warning';
}
function source(item) {
  return drone(item.id)+' · #'+item.frame_id;
}
function set(el, value) {
  if (el.textContent !== value) el.textContent = value;
}

function views(openDetail) {
  const events = document.querySelector('#overview .events');
  events.classList.add('visionSplit');
  const panel = document.createElement('section');
  panel.className = 'visionMain';
  panel.innerHTML = `
    <div class="visionHeader">
      <h2>${mark}视觉大模型</h2>
      <span class="visionModel"></span>
      <span class="visionStatus" role="status"></span>
    </div>
    <button type="button" class="visionResult">
      <span class="visionPicture">
        ${icon('capture')}<img alt="本次送检的机载原图" hidden>
        <span class="visionSource"></span>
      </span>
      <span class="visionCopy">
        <span class="visionRow"><strong></strong><span class="visionTime"></span></span>
        <span class="visionEvidence"></span>
        <span class="visionMeta"></span>
      </span>
    </button>`;
  events.prepend(panel);
  const compact = document.createElement('button');
  compact.type = 'button';
  compact.className = 'visionCompact';
  compact.innerHTML = `<span>${mark}视觉大模型<span class="visionStatus"></span></span>
    <span><strong></strong><span class="visionTime"></span></span>`;
  document.querySelector('#pilot .scenePane').before(compact);
  const overlay = document.createElement('button');
  overlay.type = 'button';
  overlay.className = 'visionOverlay';
  overlay.innerHTML = mark+'<span></span>';
  document.querySelector('#pilot .screen').append(overlay);
  const image = panel.querySelector('img');
  const mainButton = panel.querySelector('button');
  const name = panel.querySelector('.visionModel');
  const footer = panel.querySelector('.visionMeta');
  const evidence = panel.querySelector('.visionEvidence');
  const frameNumber = panel.querySelector('.visionSource');
  const summary = panel.querySelector('strong');
  const latency = panel.querySelector('.visionTime');
  const compactTitle = compact.querySelector('strong');
  const compactTiming = compact.querySelector('.visionTime');
  const overlayText = overlay.querySelector('span');
  let displayed, selectedRecord;
  mainButton.onclick = () => { if (displayed) openDetail(displayed); };
  compact.onclick = overlay.onclick = () => { if (selectedRecord) openDetail(selectedRecord); };
  function showStatus(root, state) {
    const badge = root.querySelector('.visionStatus');
    set(badge,state.label);
    badge.dataset.state = state.phase;
    badge.title = state.detail || state.label;
  }
  function overview(item,state,modelName) {
    set(name,modelName || '2 号机');
    name.title = modelName ? '2 号机 · '+modelName : '2 号机推理服务';
    showStatus(panel,state);
    if (displayed !== item) {
      displayed = item;
      if (item?.image) {
        image.src = 'data:image/jpeg;base64,'+item.image.replace(/^data:image\/jpeg;base64,/,'');
      } else image.removeAttribute('src');
      image.hidden = !item?.image;
    }
    mainButton.disabled = !item;
    mainButton.dataset.tone = tone(item);
    mainButton.title = item ? '查看 '+source(item)+' 的送检画面与模型回答' : state.detail;
    set(frameNumber,item ? source(item) : '');
    set(summary,item ? title(item) : state.headline);
    set(evidence,item ? item.error || item.evidence || '模型未返回视觉依据' : state.detail);
    set(latency,item && Number.isFinite(item.ms) ? unit(item.ms,'ms') : '');
    if (item) {
      const when = Number.isFinite(item.timestamp) ? time(item.timestamp) : '';
      const tag = manual(item) ? '手动送检' : state.historical ? '上次研判' : '最新研判';
      set(footer,[tag,when,'查看详情 ↗'].filter(Boolean).join('   ·   '));
    } else set(footer,'');
  }
  function pilot(item,state) {
    selectedRecord = item;
    showStatus(compact,state);
    const caption = item ? [manual(item) ? '手动' : '',title(item),'#'+item.frame_id].filter(Boolean).join(' · ') : state.headline;
    const elapsed = item && Number.isFinite(item.ms) ? unit(item.ms,'ms') : '';
    set(compactTitle,caption);
    set(compactTiming,elapsed);
    const ongoing = state.phase === 'busy' || state.phase === 'error';
    const detail = item ? item.error || item.evidence || title(item) : state.detail;
    compact.disabled = !item;
    compact.title = [state.detail,detail].filter(Boolean).join(' · ');
    compact.dataset.tone = tone(item);
    overlay.disabled = !item || ongoing;
    overlay.dataset.tone = ongoing ? state.phase : tone(item);
    overlay.title = ongoing ? state.detail : detail;
    const prefix = state.phase === 'replay' ? 'AI 回放' : 'AI';
    set(overlayText,ongoing || !item || state.offline ? 'AI · '+state.label :
      [prefix,caption,elapsed].filter(Boolean).join(' · '));
  }
  return {overview,pilot};
}

export function visionPanel(openDetail) {
  const view = views(openDetail);
  const jobs = new Map(), last = new Map(), pins = new Map(), notices = new Map();
  let status = {}, model, selected = 1, simulation = false, run, fresh;
  let order = 0;
  function clear() {
    jobs.clear();
    notices.clear();
    pins.clear();
    last.clear();
    model = null;
  }
  function report(id) {
    const visible = item => !id || item.id === id;
    const pinned = [...pins.values()].filter(visible).sort((a,b) => b.order-a.order)[0];
    const item = pinned?.item || [...last.values()].filter(visible).sort((a,b) => b.order-a.order)[0]?.item;
    const job = [...jobs.values()].filter(visible).sort((a,b) =>
      Number(!!manual(b))-Number(!!manual(a)) || Number(b.stage==='inferencing')-Number(a.stage==='inferencing') || b.order-a.order)[0];
    const notice = [...notices.values()].filter(visible).sort((a,b) => b.order-a.order)[0];
    function state(phase,label,headline,detail,extra = {}) {
      return {item,phase,label,headline,detail,historical:phase!=='ready',...extra};
    }
    if (status.replay) {
      return state('replay','录像回放','等待录制结果','这里只显示录制时保存的研判和原图。');
    }
    if (!status.compute) return state('offline','算力端离线','等待 2 号机连接','接通算力端后，可查看机载画面送检和研判结果。',{offline:true});
    if (simulation || model?.enabled===false || model?.mode==='SIMULATION') {
      return state('offline','仅集群仿真','图像分析已暂停','在算力集群切换至真实推理或影子调度。',{offline:true});
    }
    if (model?.service==='offline' || (!model?.service && model?.online===false)) {
      return state('error','模型离线','推理服务不可用','2 号机已连接，等待视觉模型服务恢复。',{offline:true});
    }
    if (notice && (!job || (notice.order>job.order && (manual(notice) || !manual(job))))) {
      return state('error',phases[notice.stage],phases[notice.stage],notice.reason || '本次任务未产生模型结果。');
    }
    if (job) {
      const location = id ? '' : drone(job.id)+' · ';
      const ref = job.frame_id ? source(job) : drone(job.id);
      const step = phases[job.stage];
      return state('busy',location+step,(manual(job) ? '手动送检 · ' : '')+step,
        ref+' · '+(job.reason || step)+(job.stage==='queued' && model?.queued ? '，队列 '+model.queued+' 项' : ''));
    }
    if (!status.flight || fresh && !(id ? fresh(id) : channels.some(i => fresh(i))) || model?.streams === 0) {
      return state('offline',status.flight?'等待图传':'飞行端离线','等待机载视频','收到无人机视频后，2 号机将抽取关键帧并分析。',{offline:true});
    }
    if (!model || model.service === 'probing') return state('idle','连接模型中','正在确认推理服务','正在等待 2 号机返回模型状态。');
    if (!id && model.inflight > 0) return state('busy','推理中','分析机载画面','2 号机正在处理 '+model.inflight+' 个请求。');
    return state('ready',item ? '模型在线' : '等待采样','等待首张送检图','定时分析机载关键帧，也可点击「AI 分析」立即送检。');
  }
  function render() {
    const now = performance.now();
    for (const [k,entry] of pins) if (entry.expires<=now) pins.delete(k);
    for (const [k,entry] of notices) if (entry.expires<=now) notices.delete(k);
    for (const [k,entry] of jobs) {
      if (entry.expires>now) continue;
      jobs.delete(k);
      if (manual(entry)) notices.set(entry.id,{...entry,stage:'failed',reason:'未收到本次任务的后续状态。',expires:now+6000});
    }
    const overview = report(0), pilot = report(selected);
    view.overview(overview.item,overview,overview.item?.model || model?.model);
    view.pilot(pilot.item,pilot);
  }
  function progress(msg) {
    const id = msg.id || msg.uav_id;
    if (!channels.includes(id) || !phases[msg.stage]) return;
    const now = performance.now();
    const job = {...msg,id,order:++order,expires:now+(msg.stage==='requested' ? 8000 : 65000)};
    if (manual(job)) jobs.delete('request-'+id);
    if (job.stage==='failed' || job.stage==='skipped') {
      jobs.delete(key(job));
      notices.set(id,{...job,expires:now+5000});
    } else {
      if (job.stage==='completed') job.expires=now+3000;
      jobs.set(key(job),job);
    }
  }
  document.addEventListener('click',e => {
    const button = e.target.closest?.('[data-cmd="CAPTURE"]');
    if (!button || button.disabled || status.replay || !status.compute || !status.flight || simulation) return;
    progress({stage:'requested',id:selected,manual:true,task_id:'request-'+selected});
    render();
  });
  return {
    update(next,id,simulationOnly,signal) {
      if ((status.compute && !next.compute && !next.replay) || status.replay !== next.replay) clear();
      if ((!next.flight && !next.replay) || simulationOnly) jobs.clear();
      status=next;
      selected=id;
      simulation=simulationOnly;
      fresh=signal;
      render();
    },
    message(msg) {
      if (msg.type==='REPLAY_RESET') { clear(); run=null; }
      else if (msg.type==='MODEL') model = msg;
      else if (msg.type==='TELEMETRY' && msg.run_id !== run) {
        if (run) clear();
        run=msg.run_id;
      }
      else if (msg.type==='AI_PROGRESS') {
        if (run && msg.run_id && msg.run_id!==run) return;
        progress(msg);
      }
      else if (msg.type==='AI') {
        if ((run && msg.run_id && msg.run_id!==run) || !channels.includes(msg.id)) return;
        jobs.delete(key(msg));
        if (manual(msg)) jobs.delete('request-'+msg.id);
        const result = {item:msg,id:msg.id,order:++order};
        last.set(msg.id,result);
        if (manual(msg)) pins.set(msg.id,{...result,expires:performance.now()+9000});
        if (notices.has(msg.id) && key(notices.get(msg.id))===key(msg)) notices.delete(msg.id);
      } else return;
      render();
    }
  };
}
