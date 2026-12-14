import {$,text,unit,icon,notify} from './ui.js';

const pad = n => String(n).padStart(2,'0');
const states = {I:'空闲',R:'运行',F:'故障'};
const zone = i => Math.floor(i/25)+1;
const group = i => Math.floor(i/5);

export function mountTwin(command) {
  const panel = document.querySelector('#cluster .heat');
  const body = panel.querySelector('.heatBody');
  const key = body.querySelector('.key');
  const racks = $('racks');
  const nodes = $('nodes');
  const faultCaption = document.querySelector('.simBody h3 small');
  const rackButtons = [], slots = [];
  let snapshot = null, connected = false, replay = false, slot = 0, current = -1, pending = null;
  let room = null, loading = false, spatial = true, hovered = -1;
  let lastShape = '', lastStates = '', inView = false;

  key.outerHTML = '<div class="twinBar">'+
    '<div class="twSwitch"><button id="twSpatial">三维机房</button><button id="twFlat">热力图</button></div>'+
    '<div class="twLegend"><span>空闲</span><span>运行</span><span>故障</span></div>'+
    '<span id="twLink"></span><span id="twLoad"></span></div>';
  const stage = document.createElement('div');
  stage.className = 'twStage';
  stage.innerHTML = '<div id="twViewport"></div><div id="twTip" hidden></div>'+
    '<div class="twTools">'+
    '<button id="twIn" aria-label="放大" title="放大">+</button>'+
    '<button id="twOut" aria-label="缩小" title="缩小">−</button>'+
    '<button id="twLocate" aria-label="聚焦选中机架" title="聚焦选中机架">'+icon('target')+'</button>'+
    '<button id="twFit" aria-label="复位视角" title="复位视角">'+icon('home')+'</button>'+
    '<button id="twExpand" aria-label="全屏切换" title="全屏切换">'+icon('expand')+'</button></div>'+
    '<span class="twHint">拖动旋转 · 滚轮缩放 · 双击机架聚焦</span>';
  racks.before(stage);
  const tip = $('twTip');
  const frame = $('twViewport');
  const heading = $('detailLabel');
  heading.innerHTML = '<span id="twPath"></span><span id="twCounts"></span>';
  const focusInfo = document.createElement('div');
  focusInfo.className = 'twFocus';
  focusInfo.innerHTML = '<span id="twDevice"></span><span id="twContext"></span>';
  nodes.after(focusInfo);

  for (let region=0;region<4;region++) {
    const block = document.createElement('div');
    block.className = 'region';
    block.innerHTML = '<h3>区域 0'+(region+1)+'<span>2,500 GPU</span></h3>';
    for (let i=0;i<25;i++) {
      const id = region*25+i;
      const button = document.createElement('button');
      button.className = 'rack';
      button.textContent = pad(id);
      button.onclick = () => select(id);
      block.append(button);
      rackButtons.push(button);
    }
    racks.append(block);
  }
  for (let j=0;j<25;j++) {
    const node = document.createElement('div');
    node.className = 'node';
    for (let k=0;k<4;k++) {
      const idx = j*4+k;
      const tile = document.createElement('button');
      tile.className = 'gpu';
      tile.onclick = () => {
        slot = idx;
        showSelection();
      };
      tile.onfocus = tile.onmouseenter = () => describe(idx);
      tile.onblur = tile.onmouseleave = () => describe(slot);
      node.append(tile);
      slots.push(tile);
    }
    nodes.append(node);
  }
  function describe(n) {
    const state = snapshot?.detail?.states[n];
    text('twDevice',current < 0 || !state ? '等待机架明细' :
      '服务器 '+(current*25+Math.floor(n/4))+'  /  GPU '+(current*100+n)+'  ·  '+states[state]);
  }
  function showSelection() {
    slots.forEach((el,i) => {
      el.classList.toggle('chosen',slot===i && current>=0);
      el.setAttribute('aria-pressed',slot===i && current>=0 ? 'true' : 'false');
    });
    describe(slot);
    if (faultCaption) faultCaption.textContent = pending!==null ? '正在读取机架 '+pad(pending) :
      current < 0 ? '等待机架数据' : '机架 '+pad(current)+' 内';
    document.querySelectorAll('[data-fault]').forEach(btn => {
      const name = {node:'服务器',rack:'机架',cluster:'集群',gpu:'GPU'}[btn.dataset.fault];
      btn.title = current < 0 || pending!==null ? '等待机架数据' : '模拟 '+name+' '+target(btn.dataset.fault)+' 故障';
    });
  }
  function target(scope) {
    if (current < 0 || pending!==null) return null;
    return {gpu:current*100+slot,node:current*25+Math.floor(slot/4),rack:current,cluster:group(current)}[scope];
  }
  function select(id) {
    if (!snapshot) return;
    if (replay) {
      if (id!==current) notify('回放只包含录制时选中的机架明细');
      return;
    }
    if (connected && current!==id && pending===null) {
      pending=id;
      document.querySelectorAll('[data-fault]').forEach(btn=>btn.disabled=true);
      if (faultCaption) faultCaption.textContent='正在读取机架 '+pad(id);
      command('DETAIL',{rack:id});
    }
  }
  function describeRack() {
    const data = snapshot?.racks?.[hovered];
    tip.hidden = !data;
    if (!data) return;
    tip.textContent = '区域 0'+zone(hovered)+'  /  集群 '+pad(group(hovered))+'  /  机架 '+pad(hovered)+
      '\n运行 '+data.running+'    空闲 '+(100-data.running-data.failed)+'    故障 '+data.failed;
  }
  function hover(id,e) {
    if (hovered!==id) {
      hovered = id;
      describeRack();
    }
    if (!e || tip.hidden) return;
    const rect = stage.getBoundingClientRect();
    const x = e.clientX-rect.left, y = e.clientY-rect.top;
    tip.style.left = Math.max(4,Math.min(rect.width-tip.offsetWidth-6,x+14))+'px';
    tip.style.top = (y>tip.offsetHeight+12 ? y-tip.offsetHeight-10 : y+15)+'px';
  }
  function detail() {
    const d = snapshot?.detail;
    const id = d?.rack ?? -1;
    if (current !== id) {
      slot = 0;
      lastStates = '';
      current = id;
    }
    const row = snapshot?.racks?.[id];
    text('twPath',row ? '区域 0'+zone(id)+'  /  集群 '+pad(group(id))+'  /  机架 '+pad(id) : '机架详情');
    text('twCounts',row ? '运行 '+row.running+'   空闲 '+(100-row.running-row.failed)+'   故障 '+row.failed : '—');
    text('twContext',replay ? '录制快照 · 只读' : '25 台服务器 · 每台 4 张 GPU');
    const payload = d?.states ?? '-';
    if (lastStates===payload) return;
    lastStates = payload;
    slots.forEach((el,i) => {
      const state = d?.states[i];
      el.className = 'gpu '+(state || 'emptySlot');
      el.disabled = !state;
      el.title = !state ? '无数据' : '服务器 '+(id*25+Math.floor(i/4))+' · GPU '+(100*id+i)+' · '+states[state];
      el.setAttribute('aria-label',el.title);
    });
    showSelection();
  }
  function heatmap() {
    rackButtons.forEach((b,i) => {
      const rack = snapshot?.racks?.[i];
      b.classList.toggle('selected',current===i);
      b.disabled = !rack;
      const label = '机架 '+pad(i);
      b.title = !rack ? label+' · 无数据' : label+' · 运行 '+rack.running+
        ' · 故障 '+rack.failed+' · 空闲 '+(100-rack.running-rack.failed);
      b.style.background = !rack ? '' : 'linear-gradient(90deg,#ad3e3a '+rack.failed+
        '%,#137565 '+rack.failed+'% '+(rack.failed+rack.running)+'%,#33465c 0)';
      b.setAttribute('aria-pressed',i===current?'true':'false');
    });
  }
  function fallback() {
    $('twSpatial').disabled = true;
    $('twSpatial').title = '浏览器未能启动 WebGL 2';
    switchView(false);
    notify('三维渲染不可用，已切换到机架热力图');
  }
  function visible() {
    return inView && !document.hidden && !$('cluster').hidden;
  }
  async function sync() {
    const active = visible() && spatial;
    if (room) room.show(active);
    if (!visible()) return;
    render();
    if (!active || room || loading) return;
    loading = true;
    try {
      const {createRoom} = await import('./twin-scene.js');
      room = createRoom(frame,{select,hover,fallback});
      room.show(visible() && spatial);
      room.update(snapshot,current);
    } catch (error) {
      console.warn('Three.js initialization failed',error);
      fallback();
    } finally {
      loading = false;
    }
  }
  function switchView(value) {
    spatial = value;
    racks.hidden = value;
    stage.hidden = !value;
    $('twSpatial').setAttribute('aria-pressed',String(value));
    $('twFlat').setAttribute('aria-pressed',String(!value));
    lastShape = '';
    sync();
  }
  function render() {
    const valid = !!snapshot && (connected || replay);
    const source = replay ? '回放' : !connected ? '离线' : !valid ? '等待快照' :
      snapshot.mode==='REAL' ? '仿真停用' : snapshot.mode==='SHADOW' ? '影子调度' : '仿真在线';
    const s = valid ? snapshot : null;
    text('twLink',source);
    $('twLink').dataset.source = replay ? 'replay' : valid && s.mode!=='REAL' ? 'live' : 'offline';
    text('twLoad','即时占用 '+(s?.total ? unit(100*s.running/s.total,'%',s.running>0 && s.running<10?2:1) : '—'));
    detail();
    const fingerprint = current+':'+(s?.racks?.map(r => r.running*101+r.failed).join(',') || '');
    if (lastShape === fingerprint) return;
    lastShape = fingerprint;
    if (!spatial) heatmap();
    else room?.update(s,current);
    describeRack();
  }
  $('twSpatial').onclick = () => switchView(true);
  $('twFlat').onclick = () => switchView(false);
  $('twIn').onclick = () => room?.magnify(1.35);
  $('twOut').onclick = () => room?.magnify(1/1.35);
  $('twFit').onclick = () => room?.reset();
  $('twLocate').onclick = () => room?.focus(current);
  $('twExpand').onclick = async () => {
    if (document.fullscreenElement) await document.exitFullscreen();
    else if (!document.fullscreenEnabled) panel.classList.toggle('twinPop');
    else {
      try { await panel.requestFullscreen(); }
      catch { panel.classList.toggle('twinPop'); }
    }
  };
  document.addEventListener('keydown',e => {
    if (e.key==='Escape') panel.classList.remove('twinPop');
  });
  new MutationObserver(sync).observe($('cluster'),{attributes:true,attributeFilter:['hidden']});
  new IntersectionObserver(([entry]) => { inView = entry.isIntersecting; sync(); }).observe(panel);
  document.addEventListener('visibilitychange',sync);
  switchView(true);
  return {
    target,
    update(data,online,playback) {
      connected=!!online;
      replay=!!playback;
      snapshot=connected || replay ? data : null;
      if (!connected || !data || replay || data.detail?.rack===pending) pending=null;
      if (visible()) render();
    }
  };
}
