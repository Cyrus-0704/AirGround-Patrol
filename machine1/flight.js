import {enableThunder,playThunder,silenceThunder} from './thunder.js'
window.addEventListener('pointerdown',enableThunder,{capture:true})
window.addEventListener('keydown',enableThunder,{capture:true})
window.addEventListener('pagehide',silenceThunder)
document.addEventListener('visibilitychange',()=>{if(document.hidden)silenceThunder()})
import {colors} from '/assets/fleet.js'
const query=new URLSearchParams(location.search)
let useUE=query.get('renderer')!=='three' && query.get('ue')!=='1'
let T,corridorMesh,rescueBoundary,fireSite,smokeSite
const clamp=(v,min,max)=>Math.min(max,Math.max(min,v))
import {pilot,middleRecenter} from '/assets/control.js'
import {controller,readSticks} from '/assets/gamepad.js'
import {weatherState} from '/assets/weather.js'
import {weatherControl} from '/assets/weather-control.js'
import {height,world,towers,slideSite,base,waterLevel,patrolHeight,targetLabel,missionNames} from '/assets/terrain.js'
import {ids,missions,vehicleName,rescueIds,UAV_COUNT,isGround} from '/assets/fleet.js'
import {Drone, rad} from './drone.js'
import {airTraffic} from './traffic.js'
import {Rover} from './rover.js'
import {corridor} from '/assets/corridor.js'
import {routeHint,routeLayers} from '/assets/route-layers.js'
import {dispatcher,swapPlanner} from './patrol.js'
import {createSensors} from './sensors.js'
import {CameraStream} from './encoder.js'
import {profiles,qualityOptions} from '/assets/video-quality.js'
import {instruments,viewHeading,moveOrbit} from './instruments.js'

const el = id => document.getElementById(id)
const showInstruments = instruments(el('compass'),el('attitude'))
const modes = {AUTO:'巡航中',RETURN:'返航中',LANDED:'待起飞',HOVER:'悬停',MANUAL:'手动驾驶',DIVERT:'低电返站',SWAP:'换电中',EMERGENCY:'紧急迫降'}
const groundModes = {...modes,AUTO:'巡查中',RETURN:'返站中',LANDED:'已停靠',HOVER:'停车',EMERGENCY:'电量耗尽'}
const modeLabel=s=>s.waitLanding?'等待来机降落':s.launchWait?'待起飞 '+Math.ceil(s.launchWait)+' s':s.reentry?'返回续巡点':s.plannedSwap && s.mode==='DIVERT'?'错峰返站':s.survey?.label || s.navigation?.label || (s.ground ? groundModes[s.mode] : s.mode!=='LANDED' || !s.landing ? modes[s.mode] : s.landing==='airport'?'已回场':'已着陆')
const servicing=s=>['DIVERT','SWAP','EMERGENCY'].includes(s.mode)
const drones = ids.map(id=>{
  const d=isGround(id) ? new Rover(id) : new Drone(id)
  d.state.mission=missions[id-1]
  return d
})
world.corridor=corridor
let selected = 1
let view = 'chase', rescueView=false
let socket, video, status = {}, frameRate = 0, messageTimer, retired=false
const runId = crypto.randomUUID()
// Opt-in, local-only mirror. Never block the video encoder on the editor.
const mirrorUE = new URLSearchParams(location.search).get('ue') === '1'
let uePending=false, nextUE=0
function mirrorFleet(now) {
  if (useUE || !mirrorUE || uePending || now<nextUE) return
  nextUE=now+50
  const poses=drones.map(({state:s})=>[s.x,s.z,s.y,s.roll,s.pitch,s.yaw-90,
    s.cameraPitch??-s.gimbal,s.pan,s.mode,s.battery,s.altitude,s.speed])
  uePending=true
  fetch('http://127.0.0.1:18763/pose',{
    method:'POST',body:JSON.stringify({poses,preset:weather.preset}),
    credentials:'omit',signal:AbortSignal.timeout(500)
  }).catch(()=>{nextUE=performance.now()+2000}).finally(()=>{uePending=false})
}
const send = msg => {
  if (socket?.readyState === WebSocket.OPEN) {
    if (msg.cmd==='MANUAL_MOVE' && status.owners?.[msg.id-1]==='local') {
      const drone=drones[msg.id-1]
      drone.control(msg,true)
      // Older gateways still expect MANUAL_MOVE. Their echoes are not inputs.
      if(status.local_input) {
        msg={type:'CONTROL',cmd:'LOCAL_INPUT',id:msg.id,lease:msg.lease,seq:msg.seq}
      }
    }
    socket.send(JSON.stringify(msg))
  }
  else notice('飞行端连接中，请稍后重试')
}
const controls = pilot(send, () => selected, 'local',()=>!rescueView,undefined,()=>selectedDrone().state)
const skyControl = weatherControl(controls)
let weather=weatherState(useUE?'clear':'rain')
let watched=0
const selectedDrone = () => drones[selected - 1]
const taskLabel={forest:'森林',power:'电网',slide:'灾后',wildlife:'动物',rescue:'搜救'}
const streams = drones.map(({id}) => {
  const name = vehicleName(id)
  const row=document.createElement('button')
  row.className='uav'
  row.title=name+' · '+missionNames[missions[id-1]]+(rescueIds.includes(id)?' · 分区搜索':'')
  row.dataset.id=id
  row.setAttribute('aria-label',row.title)
  row.style.setProperty('--drone', colors[id-1])
  row.innerHTML='<strong>'+name+'</strong><span class="power"></span><span class="duty">'+taskLabel[missions[id-1]]+'</span><small></small>'
  row.onclick=()=>select(id)
  el('fleet').append(row)
  const feed=document.createElement('button')
  feed.className='feed'
  feed.title=row.title
  feed.dataset.id=id
  feed.style.setProperty('--drone', colors[id-1])
  feed.innerHTML='<canvas></canvas><div><strong>'+name+'</strong><small></small></div>'
  feed.onclick=()=>select(id)
  el('streams').append(feed)
  return new CameraStream(feed.firstChild, id, runId, () => video, showCodec)
})
const rows=[...el('fleet').children], feeds=[...el('streams').children]
const filter=el('flightScope'), perPage=8
let matching=ids, sheet=0
el('fleetCount').textContent=UAV_COUNT+' 架无人机 · '+(ids.length-UAV_COUNT)+' 台无人车'
// Paging only affects the preview grid. Hidden canvases still supply video to the pipeline.
function pageOf(index) {
  const pages=Math.ceil(matching.length/perPage)
  sheet=Math.max(0,Math.min(index,pages-1))
  const shown=matching.slice(sheet*perPage,(sheet+1)*perPage)
  feeds.forEach((feed,i)=>{feed.hidden=!shown.includes(i+1)})
  el('streams').style.setProperty('--columns',Math.ceil(shown.length/2))
  el('feedPage').textContent=(sheet+1)+' / '+pages
  el('prevPage').disabled=sheet===0
  el('nextPage').disabled=sheet===pages-1
}
function filterDevices() {
  const key=filter.value
  matching=ids.filter(id=>key==='all' || (key==='air' && !isGround(id)) || (key==='ground' && isGround(id)) || missions[id-1]===key)
  rows.forEach((row,i)=>{row.hidden=!matching.includes(i+1)})
  el('fleet').scrollTop=0
  pageOf(Math.floor(matching.indexOf(selected)/perPage))
  filter.blur()
}
function revealCurrent() {
  if (!matching.includes(selected)) { filter.value='all'; filterDevices() }
  pageOf(Math.floor(matching.indexOf(selected)/perPage))
  const list=el('fleet'), row=rows[selected-1]
  if (row.offsetTop<list.scrollTop || row.offsetTop+row.offsetHeight>list.scrollTop+list.clientHeight)
    list.scrollTop=row.offsetTop-(list.clientHeight-row.offsetHeight)/2
}
filter.onchange=()=>{filterDevices();if(matching.includes(selected))revealCurrent()}
el('prevPage').onclick=e=>{pageOf(sheet-1);e.currentTarget.blur()}
el('nextPage').onclick=e=>{pageOf(sheet+1);e.currentTarget.blur()}
el('locateCurrent').onclick=e=>{revealCurrent();e.currentTarget.blur()}
const wideFov=2*Math.atan(Math.tan(85*rad/2)*9/16)/rad
let cameras,mainCamera,projected,guideScene
const pin=el('waypointPin')
const canvas=el('scene')
const overlays=[...document.querySelectorAll('.videoTitle,.wind,.perspective,.airspaceBar,#compass,[data-keyboard],#rescueView,.hud')]
let viewWidth=0,viewHeight=0,overlayBoxes=[]
const observeHud=new ResizeObserver(()=>{
  const rect=canvas.getBoundingClientRect()
  viewWidth=rect.width
  viewHeight=rect.height
  overlayBoxes=overlays.map(e=>e.getBoundingClientRect()).filter(r=>r.width).map(r=>({
    left:r.left-rect.left,right:r.right-rect.left,top:r.top-rect.top,bottom:r.bottom-rect.top
  }))
})
for(const node of [canvas,...overlays])observeHud.observe(node)

// Only the text moves. The diamond stays at the camera projection, including
// when the label has to fall below the top instruments or above the bottom bar.
function placePin(u,v) {
  const x=u*viewWidth,y=v*viewHeight
  const labelX=clamp(x,72,viewWidth-72)
  let top=16,bottom=viewHeight-16,covered=false
  for(const box of overlayBoxes) {
    if(x>=box.left-11 && x<=box.right+11 && y>=box.top-11 && y<=box.bottom+11)covered=true
    if(box.right<labelX-72 || box.left>labelX+72)continue
    if(box.top<viewHeight*.5)top=Math.max(top,box.bottom+18)
    else bottom=Math.min(bottom,box.top-18)
  }
  const labelY=y-27<top ? Math.max(y+27,top) : Math.min(y-27,bottom)
  pin.classList.toggle('covered',covered)
  pin.style.setProperty('--dx',(labelX-x)+'px')
  pin.style.setProperty('--dy',(labelY-y)+'px')
  pin.style.left=u*100+'%'
  pin.style.top=v*100+'%'
}
function locateWaypoint(drone) {
  const s=drone.state
  const [x,z]=drone.target
  const y=Math.max(waterLevel,height(x,z))+(s.homeLeg||s.pad||s.ground?1.1:patrolHeight(s.id))
  projected.set(x,y,z).project(mainCamera)
  pin.hidden=(!s.reentry && !s.navigation && !s.homeLeg && !s.pad && (s.ground || world.routes[s.id-1].length<2)) ||
    s.mode==='SWAP' || !scope.visible(s.id) || projected.z< -1 || projected.z>1 ||
    Math.abs(projected.x)>.94 || Math.abs(projected.y)>.76
  const label=targetLabel(s)
  if (pin.firstChild.textContent!==label) pin.firstChild.textContent=label
  if(pin.hidden) return
  placePin((1+projected.x)*.5,(1-projected.y)*.5)
}
const orbit={angle:0,elevation:.28,radius:11}
const rescueDefault={angle:-Math.atan2(.81,.66),elevation:.39,radius:31}
const fireOrbit={...rescueDefault}
let dropView=0
const activeOrbit=()=>rescueView?fireOrbit:view==='first'?null:orbit
// Paint the controls and the loading indicator before constructing the terrain.
await new Promise(resolve=>{
  requestAnimationFrame(()=>setTimeout(resolve,0))
  setTimeout(resolve,75) // RAF is suspended when the operator opens the console in a background tab.
})
// Separate drawing surfaces allow switching without recreating controls, sockets or vehicles.
let renderer,ue,ueSession,scene,birds,particles,update,buildings,visibleFrom,reflect
let observe,threeWorld
const idleHelicopter={state:{phase:'standby',label:'待命',water:0}}
let helicopter=idleHelicopter,fire={active:false}
async function prepareThree(){
  if(threeWorld)return threeWorld.ready
  const [three,airspace,heli,forest]=await Promise.all([
    import('/assets/three.module.js'),import('/assets/airspace.js'),
    import('./helicopter.js'),import('./forest.js')
  ])
  T=three
  corridorMesh=airspace.corridorMesh
  rescueBoundary=airspace.rescueBoundary
  fireSite=forest.fireSite
  smokeSite=forest.smokeSite
  cameras=streams.map(()=>new T.PerspectiveCamera(wideFov,16/9,.15,5500))
  for(const camera of cameras)camera.userData.stream=true
  mainCamera=new T.PerspectiveCamera(57,1,.15,5500)
  projected=new T.Vector3()
  guideScene=new T.Scene()
  renderer=new T.WebGLRenderer({canvas,antialias:false,powerPreference:'high-performance'})
  renderer.shadowMap.enabled=true
  renderer.shadowMap.type=T.PCFShadowMap
  renderer.shadowMap.autoUpdate=false
  const world3d=forest.buildScene()
  // Let the large GLBs finish downloading before the first WebGL shader compile.
  world3d.ready=world3d.ready?.catch(err=>notice('场景模型加载失败 · '+err.message))
  world3d.observe=createSensors(world3d)
  world3d.helicopter=heli.createHelicopter(world3d.scene)
  threeWorld=world3d
  ;({scene,birds,particles,update,buildings,visibleFrom,reflect}=world3d)
  return world3d.ready
}
const traffic=airTraffic(drones)
const allocate=dispatcher(drones)
const scheduleSwap=swapPlanner(drones)
const rescueButton=el('rescueView')
rescueButton.onclick=()=>{
  if(!rescueView) {
    controls.release()
    dropView=Number(['hover','drop'].includes(helicopter.state.phase))
  }
  rescueView=!rescueView
  rescueButton.blur()
  refresh()
}
// A separate scene uses the main camera depth buffer. No guide reaches the video encoder.
const guides=new Map()
const lanes=new Map()
const guideColors=['#37dbae','#ffb555','#6eb9ff',...colors.slice(3)]
const scope=routeLayers(['showGuide'],guideColors)
let rescueLayer
function flightLane(d,route,transfer,entry) {
  const color=guideColors[d.id-1]
  const lane=corridorMesh(route,d.home,color,1,transfer,corridor,entry)
  Object.assign(lane.userData,{plan:route,transfer,entry})
  guideScene.add(lane)
  return lane
}
function drawGuide() {
  if (scope.mode==='none' || view==='first') return
  const showZone=world.rescueZone && rescueIds.some(id=>scope.visible(id))
  if(showZone && !rescueLayer) {
    rescueLayer=rescueBoundary(world.rescueZone)
    guideScene.add(rescueLayer)
  }
  if(rescueLayer)rescueLayer.visible=!!showZone
  let built=false
  for(const d of drones) {
    let g=guides.get(d)
    const s=d.state
    const show=scope.visible(d.id)
    const route=world.routes[d.id-1]
    const fixed=!s.ground && route?.length>1 && !(world.rescueZone && rescueIds.includes(d.id))
    let lane=lanes.get(d)
    if(lane)lane.visible=show && fixed
    if(show && fixed) {
      const transfer=s.navigation || s.pad || s.reentry?null:s.corridor?.transfer
      const entry=transfer?s.corridor.entry??0:0
      // Opening all layers should not triangulate an entire valley in one frame.
      if(!built && (lane?.userData.plan!==route || lane.userData.transfer!==transfer || lane.userData.entry!==entry)) {
        if(lane){guideScene.remove(lane);lane.userData.dispose()}
        lane=flightLane(d,route,transfer,entry)
        lanes.set(d,lane)
        built=true
      }
      lane?.userData.highlight(scope.mode==='custom' || d.id===selected)
    }
    const visible=show && !!(s.reentry || s.navigation || s.homeLeg || s.pad)
    if(g) g.visible=visible
    if(!visible) continue
    if(!g) {
      const geometry=new T.BufferGeometry()
      geometry.setAttribute('position',new T.BufferAttribute(new Float32Array(6),3))
      g=new T.Line(geometry,new T.LineBasicMaterial({color:colors[d.id-1],transparent:true}))
      g.frustumCulled=false
      guides.set(d,g)
      guideScene.add(g)
    }
    const [x,z]=s.via?.[0]||d.target, line=g.geometry.attributes.position
    line.setXYZ(0,s.x,s.y+(s.ground ? .16 : 0),s.z)
    line.setXYZ(1,x,Math.max(waterLevel,height(x,z))+(s.ground ? .16 : s.homeLeg?1.1:patrolHeight(s.id)),z)
    line.needsUpdate=true
    g.material.opacity=d.id===selected?1:.52
  }
  renderer.autoClear=false
  try { renderer.render(guideScene,mainCamera) }
  finally { renderer.autoClear=true }
}
const qualitySelect=el('resolution')
qualityOptions(qualitySelect)
const profile=()=>profiles[qualitySelect.selectedIndex]
let remote=null,requestedView=null,lastFrame=performance.now(),fpsStart=lastFrame,frames=0
function resize() {
  if(useUE||!renderer)return
  const {clientWidth:w,clientHeight:h}=canvas
  if (!w || !h) return
  const ratio=Math.min(devicePixelRatio || 1, 1.3, (remote?1080:1720)/w)
  const {width,height}=profile()
  renderer.setSize(Math.max(width,Math.round(w*ratio)),Math.max(height,Math.round(h*ratio)),false)
  mainCamera.aspect=w/h
  mainCamera.updateProjectionMatrix()
}
new ResizeObserver(resize).observe(canvas)

function showCodec() {
  el('codec').textContent = remote ? vehicleName(remote.id)+' 驾驶优先 · 其余每 5 秒更新' :
    streams.some(s=>s.fallback) ? 'H.264 · FFmpeg 转码' : 'H.264 · WebCodecs'
}
function mainStream(id) {
  return remote ? id===remote.id : id===selected || id===watched || !!status.owners?.[id-1]
}
function syncStreams(reschedule=false) {
  const now=performance.now()
  for(const s of streams) {
    const active=mainStream(s.id)
    // Only the channels being watched get the full capture surface and encoder.
    const {width,height,fps:limit}=active?profile():profiles[0]
    const fps=remote && !useUE ? Math.min(limit,30) : limit
    const changed=s.canvas.width!==width || s.fps!==fps
    if(changed) s.configure(width,height,fps).catch(err=>notice('图传初始化失败 · '+err.message))
    s.driving=remote?.id===s.id
    if(changed || reschedule) {
      s.due=active?0:now+(remote?5000:330)*s.id/streams.length
      s.pixelDue=s.due
      s.force=true
    }
  }
  showCodec()
}
// A confirmed lease survives lost PILOT_VIEW heartbeats and older gateways.
// This only prioritizes video. It cannot grant or renew control.
function reconcilePilot(){
  const owner=status.gateway?(status.owners?.indexOf('remote')??-1)+1:0
  const id=owner || requestedView?.id || 0
  if(id===(remote?.id??0))return false
  remote=id?{id}:null
  resize()
  syncStreams(true)
  return true
}
function pilotView(id,quality='off') {
  const now=performance.now()
  let changed=false
  if(quality==='off') {
    requestedView=null
  } else {
    if(!ids.includes(id)) return
    // Heartbeats only renew priority. They must not undo a local quality change.
    if(quality==='current') quality=qualitySelect.value
    if(!profiles.some(p=>p.key===quality)) return
    changed=quality!==qualitySelect.value
    qualitySelect.value=quality
    requestedView={id,expiry:now+5000}
  }
  if(!reconcilePilot()&&changed){resize();syncStreams(true)}
}
qualitySelect.onchange=()=>{
  resize()
  syncStreams()
  qualitySelect.blur()
}
function notice(message) {
  el('notice').textContent=message
  el('notice').hidden=false
  clearTimeout(messageTimer)
  messageTimer=setTimeout(()=>el('notice').hidden=true,3100)
}
function select(id) {
  rescueView=false
  if (selected!==id) {
    controls.release()
    pin.hidden=true
  }
  selected=id
  syncStreams()
  if(!remote) streams[id-1].due=0
  scope.select(id)
  document.documentElement.style.setProperty('--selected', colors[id-1])
  el('current').textContent=vehicleName(id)
  const ground=selectedDrone().state.ground
  el('first').textContent=ground?'车载':'机载'
  el('attitudeTitle').textContent=ground?'车身姿态':'飞行姿态'
  el('dataTitle').textContent=ground?'行驶数据':'飞行数据'
  el('altitudeLabel').textContent=ground?'行驶挡位':'离地高度'
  el('altitudeUnit').hidden=ground
  el('speedLabel').textContent=ground?'行驶速度':'飞行速度'
  el('verticalMotion').hidden=ground
  el('hold').textContent=ground?'停车':'悬停'
  el('return').textContent=ground?'返站':'返航'
  el('auto').textContent=ground?'自动巡查':'自动巡航'
  if(view==='chase') orbit.radius=ground?5:11
  rows.forEach((row,i)=>{
    row.classList.toggle('active',i===id-1)
    row.setAttribute('aria-pressed',i===id-1)
    feeds[i].classList.toggle('active',i===id-1)
  })
  revealCurrent()
  refresh()
}
function setView(next) {
  rescueView=false
  pin.hidden=true
  view=next
  el('reticle').hidden=view!=='first'
  el('showGuide').hidden=view==='first'
  for(const btn of el('views').children) btn.classList.toggle('active',btn.dataset.view===view)
  if(view==='chase') Object.assign(orbit,{angle:0,elevation:.28,radius:selectedDrone().state.ground?5:11})
  if(view==='orbit' && orbit.radius<50) Object.assign(orbit,{radius:118,elevation:.49,angle:.52})
  refresh()
}

function refresh() {
  const s=selectedDrone().state
  const h=helicopter.state
  const busy=h.phase!=='standby'
  if(!busy && !fire.active) rescueView=false
  const mission=rescueView?'消防观察':missionNames[s.mission]
  if(el('mission').textContent!==mission)el('mission').textContent=mission
  const legend=!rescueView && view==='first' ? el('first').textContent+'视角 · 方向键调整 · 中键回正' :
    '拖动旋转 · 滚轮缩放 · 中键回正'
  if(el('legend').textContent!==legend)el('legend').textContent=legend
  rescueButton.hidden=!busy && !fire.active
  rescueButton.setAttribute('aria-pressed',rescueView?'true':'false')
  rescueButton.textContent=(busy?'消防机 · '+h.label+' · '+h.water+' L':'林区火情 · 等待双模型确认')+
    (rescueView?'　返回驾驶视角':'　查看现场 ↗')
  el('reticle').hidden=rescueView||view!=='first'
  const hint=routeHint(s)
  const lane=!s.ground && selectedDrone().route.length>1 && !s.navigation && !s.corridor?.free && s.corridor
  el('airspace').classList.toggle('limit',servicing(s)||!!lane?.warning)
  const nav=s.navigation
  el('airspace').textContent=nav ? nav.label+' · '+(nav.contact ?
    '线索距离 '+Math.round(Math.hypot(nav.contact[0]-s.x,nav.contact[1]-s.z))+' m':'已搜索 '+nav.visited+' 个区域') :
    s.homeLeg&&!s.station?'返回基地':lane&&!servicing(s)?
      (hint || lane.warning || (lane.transfer?'接入航道':'航线走廊'))+
      ' · 横向余量 '+Math.round(lane.margin)+' m · 离地 '+Math.round(lane.floor)+'–'+lane.ceiling+' m':hint
  skyControl.update(weather, retired || socket?.readyState!==WebSocket.OPEN)
  refreshInstruments(s)
  const owner=status.owners?.[selected-1]
  const unavailable=status.flight && selected>status.owners?.length
  el('altitude').textContent=s.ground?s.gear:s.altitude.toFixed(1)
  el('speed').textContent=s.speed.toFixed(1)
  el('yaw').textContent=Math.round(s.yaw)%360
  el('angle').textContent=Math.round(s.gimbal)
  el('mode').textContent=s.takingOff?'起飞中':s.boost?'手动加速':modeLabel(s)
  el('pilot').textContent=owner==='local' ? '本地驾驶' : owner==='remote' ? '远程驾驶' : '未接管'
  el('pilot').classList.toggle('taken',Boolean(owner))
  el('manual').textContent=owner==='local' ? '释放控制' : owner==='remote' ? '远程驾驶中' : '手动驾驶'
  el('manual').dataset.cmd=owner==='local'?'RELEASE_CONTROL':'TAKE_CONTROL'
  for (const btn of el('actions').children) btn.disabled=unavailable||owner==='remote'||servicing(s)
  if(servicing(s)) el('manual').textContent=modeLabel(s)
  if(unavailable) el('manual').textContent='需重启后台'
  el('connection').textContent=unavailable?'旧后台仅支持 '+status.owners.length+' 台 · 请重启三端':retired?'其他窗口正在飞行 · 刷新恢复':status.gateway?'已连接指挥中心':socket?.readyState===1?'本地运行 · 指挥端离线':'飞行端连接中'
  el('gateway').classList.toggle('online',!!status.gateway)
  el('clock').textContent=new Date().toLocaleTimeString('zh-CN',{hour12:false})
  drones.forEach(({state:d},i)=>{
    const row=rows[i]
    if(row.hidden)return
    const phase=modeLabel(d),power=Math.round(d.battery)+'%'
    if(row.lastChild.textContent!==phase)row.lastChild.textContent=phase
    if(row.children[1].textContent!==power)row.children[1].textContent=power
    row.classList.toggle('low',d.battery<20)
  })
}
function onCommand(msg) {
  if(msg.type==='SUPERSEDED') {
    retired=true
    silenceThunder()
    ueSession?.abort()
    pending?.abort()
    controls.destroy()
    video?.close()
    socket?.close()
    return
  }
  if (msg.type==='STATUS') {
    status=msg
    if(!status.gateway) {
      watched=0
      requestedView=null
    }
    if(!reconcilePilot())syncStreams()
    for(const d of drones) {
      d.confirmOwner(status.owners?.[d.id-1],status.leases?.[d.id-1])
    }
    controls.update(status)
    return
  }
  if (msg.type==='NOTICE') return notice(msg.message)
  if (msg.type!=='CONTROL') return
  if(useUE&&['FIRE_RESPONSE','TOGGLE_TOWER','TOGGLE_SLIDE','SPAWN_FIRE','SPAWN_SMOKE','CLEAR_EVENT'].includes(msg.cmd)){
    notice('UE5 场景暂未接入该事件')
    return
  }
  if(msg.cmd==='FIRE_RESPONSE') {
    if(msg.run_id===runId && fire.active && msg.fire_epoch===fire.epoch && helicopter.dispatch(msg))
      notice('YOLO 和 Qwen 同帧确认明火，已派出消防直升机')
    return
  }
  if(msg.cmd==='TAKE_CONTROL' && msg.owner==='local') rescueView=false
  if(msg.cmd==='WATCH' && ids.includes(msg.id)) {
    watched=msg.id
    if(!remote) { syncStreams(); streams[watched-1].due=0; streams[watched-1].force=true }
    return
  }
  if(msg.cmd==='PILOT_VIEW') return pilotView(msg.id,msg.quality)
  const drone=drones[msg.id-1]
  if(msg.cmd==='SET_WEATHER') {
    weather=weatherState(msg.preset,msg.speed,msg.direction)
    if(weather.preset!=='rain')silenceThunder()
    streams.forEach(s=>s.force=true)
  }
  else if(msg.cmd==='TOGGLE_TOWER') buildings.toggleTower(true)
  else if(msg.cmd==='TOGGLE_SLIDE') buildings.debris.visible=!buildings.debris.visible
  else if(msg.cmd==='SPAWN_SMOKE') particles.smoke.visible=true
  else if(msg.cmd==='SPAWN_FIRE') particles.ignite()
  else if(msg.cmd==='CLEAR_EVENT') {
    const task=drone?.state.mission
    if(task==='forest') particles.clear()
    if(task==='power' && buildings.tilted) buildings.toggleTower()
    if(task==='slide') buildings.debris.visible=false
  }
  else if(msg.cmd==='KEYFRAME') streams.forEach(s=>{
    if((msg.all || s.id===msg.id) && (!remote || s.driving)) {
      s.force=true
      if(!msg.all || s.driving)s.pixelDue=s.due=0
    }
  })
  else if(msg.cmd==='CAPTURE' && drone) {
    streams[msg.id-1].capture=true
    streams[msg.id-1].due=0
  }
  else if(drone) {
    if(msg.cmd==='MANUAL_MOVE' && msg.owner==='local') return
    drone.control(msg)
    if(msg.cmd==='CAMERA_ROTATE' && msg.owner==='local' && drone===selectedDrone()) {
      centerView()
    }
  }
}

function connect() {
  if(retired) return
  socket=new WebSocket('ws://'+location.host+'/ws')
  socket.onopen=()=>send(world)
  socket.onmessage=event=>onCommand(JSON.parse(event.data))
  socket.onclose=()=>{
    watched=0
    requestedView=null
    drones.forEach(d=>{if(d.lease!=null) d.stop()})
    status={}
    reconcilePilot()
    controls.update(status)
    if(!retired) setTimeout(connect,1000)
  }
}
function videos() {
  if(retired) return
  video=new WebSocket('ws://'+location.host+'/video')
  video.onopen=()=>streams.forEach(s=>s.force=true)
  video.onclose=()=>{if(!retired)setTimeout(videos,1000)}
}
el('actions').onclick=e=>{
  const cmd=e.target.dataset.cmd
  if(cmd==='RELEASE_CONTROL') controls.release()
  else if(cmd) controls.command(cmd)
  e.target.blur()
}
el('patrol').onclick=()=>{
  drones.forEach(({id,state})=>{if(!servicing(state) && status.owners?.[id-1]!=='remote') controls.command('AUTO_PATROL',id)})
  el('patrol').blur()
}
el('views').onclick=e=>{if(e.target.dataset.view) setView(e.target.dataset.view)}
el('help').onclick=()=>{controls.release(); el('shortcuts').showModal()}
el('fullscreen').onclick=async()=>{
  try {
    if (document.fullscreenElement) await document.exitFullscreen()
    else await document.documentElement.requestFullscreen()
  } catch { notice('浏览器未允许全屏') }
}
el('close').onclick=()=>el('shortcuts').close()
window.addEventListener('keydown',e=>{
  if (e.repeat || e.ctrlKey || e.altKey || e.metaKey || document.querySelector('dialog[open],[popover]:popover-open') || e.target.tagName==='SELECT') return
  if (/^Digit\d$/.test(e.code)) {
    const n=Number(e.code.at(-1))||10
    if(!e.shiftKey||n<=5) select(e.shiftKey?n+UAV_COUNT:n)
  }
  if (e.code==='KeyV') setView(({chase:'first',first:'orbit',orbit:'chase'})[view])
})
function centerView() {
  orbit.angle=0
  orbit.elevation=view==='orbit' ? .49 : .28
}
middleRecenter(canvas,()=>{
  if(rescueView) {
    Object.assign(fireOrbit,rescueDefault)
    return
  }
  centerView()
  if(status.owners?.[selected-1]!=='remote') controls.command('CAMERA_ROTATE')
})
canvas.onpointerdown=e=>{if(e.button!==1 && activeOrbit())canvas.setPointerCapture(e.pointerId)}
canvas.onpointermove=e=>{
  const lens=activeOrbit()
  if(!lens || !canvas.hasPointerCapture(e.pointerId))return
  lens.angle-=e.movementX*.006
  lens.elevation=clamp(lens.elevation+e.movementY*.006,-.17,1.5)
}
canvas.onwheel=e=>{
  const lens=activeOrbit()
  if(!lens)return
  e.preventDefault()
  const minimum=rescueView?14:selectedDrone().state.ground?2.6:6
  lens.radius=clamp(lens.radius*Math.exp(e.deltaY*.001),minimum,rescueView?105:620)
}
window.addEventListener('pagehide',()=>{
  retired=true
  ueSession?.abort()
  pending?.abort()
  controls.destroy()
  socket?.close()
  video?.close()
})
window.addEventListener('pageshow',e=>{if(e.persisted)location.reload()})
document.addEventListener('visibilitychange',()=>{if(document.hidden) controls.release()})

function lens(camera,fov) {
  if(camera.fov===fov) return
  camera.fov=fov
  camera.updateProjectionMatrix()
}
function onboard(camera,s) {
  lens(camera,s.cameraFov||(s.ground?38:wideFov))
  camera.position.set(s.x,s.y+(s.ground?1.18:-.36),s.z)
  camera.rotation.set(s.cameraPitch*rad,-(s.yaw+s.pan)*rad,s.cameraRoll*rad,'YXZ')
}
function refreshInstruments(s) {
  showInstruments(selectedDrone(),s.boost?'加速中':modeLabel(s),viewHeading(s,view,orbit.angle))
}
function externalView(s) {
  lens(mainCamera,57)
  const angle=viewHeading(s,view,orbit.angle)*rad
  const tilt=orbit.elevation
  const dist=orbit.radius*Math.cos(tilt)
  const x=s.x-dist*Math.sin(angle),z=s.z+dist*Math.cos(angle)
  mainCamera.position.set(x, Math.max(height(x,z)+2, s.y+orbit.radius*Math.sin(tilt)), z)
  mainCamera.lookAt(s.x,s.y+(view==='chase' ? .68 : 0),s.z)
}
// Rotate around the moving aircraft in world space. Widen the framing at
// the drop to include both the aircraft and the water impact point.
function fireView(dt) {
  const h=helicopter.state, waiting=h.phase==='standby'
  if(document.hasFocus() && !document.querySelector('dialog[open],[popover]:popover-open')) {
    const pad=controller()
    if(pad?.buttons[11]?.pressed)Object.assign(fireOrbit,rescueDefault)
    else if(pad)moveOrbit(fireOrbit,readSticks(pad),dt)
  }
  const {angle,elevation,radius}=fireOrbit
  const x=waiting?fire.x:h.x,z=waiting?fire.z:h.z
  const ground=height(x,z)
  const overFire=h.phase==='hover'||h.phase==='drop'
  dropView+=(Number(overFire)-dropView)*(1-Math.exp(-dt*3.5))
  const distance=radius*(waiting?2.8:1+.95*dropView)
  const horizontal=distance*Math.cos(elevation)
  const y=waiting?ground+14:h.y-dropView*Math.min(distance*.26,Math.max(0,h.y-ground-18))
  const cx=x-horizontal*Math.sin(angle),cz=z+horizontal*Math.cos(angle)
  lens(mainCamera,55)
  mainCamera.position.set(cx,Math.max(height(cx,cz)+2,y+distance*Math.sin(elevation)),cz)
  mainCamera.lookAt(x,y,z)
}
let nextShadow=0, nextTelemetry=0, nextInstruments=0
function render(now) {
  if (retired || now-lastFrame < 9) return
  if(requestedView && now>=requestedView.expiry)pilotView(0)
  // In high-rate mode avoid painting a redundant preview just before the
  // cameras are due. RAF and worker wake-ups share the same capture deadline.
  if (!useUE && (remote && now-lastFrame<67 || !remote && profile().fps>=60) &&
      !streams.some(s=>s.ready && (s.capture || now+2>=s.due))) return
  const dt=Math.max(0,Math.min((now-lastFrame)/1000,.1))
  lastFrame=now
  traffic(now*.001)
  for(const d of drones) {
    const leased=d.lease!=null
    d.step(dt,now,weather,observe)
    if(leased && d.lease==null && status.owners?.[d.id-1]==='local')
      controls.release()
  }
  if(!rescueView && view!=='first' && status.owners?.[selected-1]==='local')
    moveOrbit(orbit,selectedDrone().pad,dt)
  scheduleSwap(now*.001)
  allocate(now*.001)
  if(useUE){
    const id=selected,mode=view
    ue.draw({now,drones,selected,view,orbit,weather,streams,active:mainStream,scope,
      current:()=>!retired&&id===selected&&mode===view})
    if(now>=nextInstruments){refreshInstruments(selectedDrone().state);nextInstruments=now+40}
  }else{
  update(drones, now*.001, weather,point=>{
    const s=selectedDrone().state
    playThunder(Math.hypot(s.x-point.x,s.y-point.y,s.z-point.z))
  })
  mirrorFleet(now)
  const burning=fire.active
  helicopter.update(dt,now*.001,weather,fire)
  if(burning && !fire.active)notice('投水命中，明火已熄灭')
  for(const d of drones) if(d.state.mission==='forest')d.state.fireEpoch=fire.active?fire.epoch:0
  if(now>=nextShadow && drones.some(d=>Math.hypot(d.state.x-base[0],d.state.z-base[1])<75)){
    renderer.shadowMap.needsUpdate=true
    nextShadow=now+(remote?500:100)
  }
  renderer.setScissorTest(true)
  // Budget the less urgent views by oldest deadline. Never let them delay a driving view.
  const due=streams.filter(s=>s.ready && (s.capture || now+2>=s.due))
  const active=s=>s.driving?3:s.capture?2:mainStream(s.id)?1:0
  due.sort((a,b)=>active(b)-active(a) || a.due-b.due)
  let remaining=remote?1:2
  for(const s of due){
    const i=s.id-1,priority=active(s)
    if(!priority && remaining--<=0) break
    const {width:w,height:h}=s.canvas
    renderer.setViewport(0,canvas.height-h,w,h)
    renderer.setScissor(0,canvas.height-h,w,h)
    onboard(cameras[i],drones[i].state)
    visibleFrom(cameras[i])
    birds[i].root.visible=false
    renderer.render(scene,cameras[i])
    birds[i].root.visible=true
    s.draw(canvas,drones[i].state,now,priority ? s.fps : remote ? .2 : 2)
  }
  renderer.setScissorTest(false)
  renderer.setViewport(0,0,canvas.width,canvas.height)
  // Background tabs still publish all vehicle cameras.
  if (!document.hidden) {
    const bird=birds[selected-1].root
    const state=selectedDrone().state
    if(rescueView) {
      fireView(dt)
      pin.hidden=true
    }
    else if (view==='first') onboard(mainCamera,state)
    else externalView(state)
    visibleFrom(mainCamera)
    bird.visible=rescueView || view!=='first'
    if (!remote && view!=='first') reflect(renderer,mainCamera,now)
    renderer.render(scene,mainCamera)
    if(!rescueView)drawGuide()
    // Keep the view-relative arrow responsive between 180 ms telemetry messages.
    if (now>=nextInstruments || pin.firstChild.textContent!==targetLabel(state)) {
      if(now<nextTelemetry) refreshInstruments(state)
      nextInstruments=now+40
    }
    if(!rescueView)locateWaypoint(selectedDrone())
    bird.visible=true
  }
  }
  frames++
  if(now-fpsStart>=1000) {
    frameRate=Math.round(1000*(useUE?ue.frames():frames)/(now-fpsStart))
    el('fps').textContent=frameRate+' FPS'
    streams.forEach((s,i)=>{
      const rate=Math.round(1000*s.sent/(now-fpsStart))
      const age=Math.floor((now-(s.lastSent??0))/1000)
      feeds[i].querySelector('small').textContent=useUE&&!rate?(s.lastSent?age+' 秒前':'等待帧'):rate+' FPS'
      s.sent=0
    })
    frames=0
    fpsStart=now
  }
  if (now<nextTelemetry) return
  nextTelemetry=now+180
  refresh()
  if (socket?.readyState !== WebSocket.OPEN) return
  send({type:'TELEMETRY',run_id:runId,uavs:drones.slice(0,UAV_COUNT).map(d=>d.state),rovers:drones.slice(UAV_COUNT).map(d=>d.state),fps:frameRate,video_quality:qualitySelect.value,
    mission:world.mission,weather,helicopter:helicopter.state,observer:!document.hidden,
    scene:useUE?{smoke:false,fire:false,fire_epoch:0,tower:false,tower_angle:0,slide:false}:{smoke:particles.smoke.visible,fire:particles.fire.visible,fire_epoch:fire.active?fire.epoch:0,
      tower:buildings.tilted,tower_angle:buildings.tower.angle,slide:buildings.debris.visible}})
}
const switches=[...document.querySelectorAll('[data-engine]')]
const loading=el('loading'),qualityHint=qualitySelect.parentElement.title
let pending,started=false
function showEngine(target){
  for(const button of switches){
    const engine=button.dataset.engine==='ue5'
    button.setAttribute('aria-pressed',String(engine===useUE))
    button.setAttribute('aria-busy',String(engine===target))
  }
}
async function switchEngine(target){
  if(retired)return
  if(!pending&&started&&target===useUE)return
  pending?.abort()
  pending=null
  if(started&&target===useUE){
    if(!useUE)loading.hidden=true
    showEngine()
    return
  }
  const request=new AbortController()
  pending=request
  const signal=request.signal
  showEngine(target)
  loading.hidden=false
  loading.textContent=target?'正在连接 UE5…':'正在构建 Three.js 场景…'
  try{
    if(target){
      const {connectUE}=await import('./ue-renderer.js')
      signal.throwIfAborted()
      const surface=document.createElement('canvas')
      surface.className='pixelViewport'
      canvas.before(surface)
      signal.addEventListener('abort',()=>surface.remove(),{once:true})
      ue=await connectUE(surface,loading,signal)
      signal.throwIfAborted()
      ueSession=request
    }else{
      await prepareThree()
      signal.throwIfAborted()
      ueSession?.abort()
      ueSession=ue=null
      renderer.shadowMap.needsUpdate=true
      loading.hidden=true
    }
  }catch(err){
    if(signal.aborted)return
    request.abort()
    pending=null
    showEngine()
    loading.hidden=started
    loading.textContent='渲染器启动失败，请切换引擎'
    notice((target?'UE5':'Three.js')+' 启动失败 · '+err.message)
    return
  }
  pending=null
  silenceThunder()
  useUE=target
  canvas.style.opacity=target?'0':'1'
  helicopter=target?idleHelicopter:threeWorld.helicopter
  fire=target?{active:false}:particles.incident
  observe=target?undefined:threeWorld.observe
  rescueView=false
  pin.hidden=true
  document.title='林巡 · '+(target?'UE5':'Three.js')+' 飞行模拟台'
  qualitySelect.parentElement.title=target?'UE5 优先传输驾驶与观看通道，其余机位轮询':qualityHint
  const url=new URL(location.href)
  if(target)url.searchParams.delete('ue')
  if(target)url.searchParams.delete('renderer')
  else url.searchParams.set('renderer','three')
  history.replaceState(history.state,'',url)
  showEngine()
  resize()
  frames=0
  lastFrame=fpsStart=performance.now()
  if(!started){
    started=true
    for(const d of drones)d.control({cmd:'AUTO_PATROL'})
    select(1)
    connect()
    videos()
    animate()
  }else{
    syncStreams(true)
    refresh()
  }
}
for(const button of switches)button.onclick=()=>{
  button.blur()
  switchEngine(button.dataset.engine==='ue5')
}
switchEngine(useUE)
function animate() {
  requestAnimationFrame(animate)
  render(performance.now())
}
const cadence=new Worker('/machine1/cadence.js')
cadence.onmessage=()=>{
  cadence.postMessage(0)
  const t=performance.now()
  if (started && (document.hidden || streams.some(s=>t+2>=s.due))) render(t)
}

// Side-by-side test captures use the same world, camera optics and particle materials as flight.
window.collectSamples=(suite='forest',alternate=false)=>{
  if(useUE||!started)throw Error('请先切换到 Three.js')
  const cam=cameras[0].clone()
  lens(cam,wideFov)
  const {smoke,fire,mist}=particles
  const saved=[smoke,fire,mist].map(g=>({position:g.position.clone(),visible:g.visible}))
  const savedTower=buildings.tilted, savedSlide=buildings.debris.visible
  buildings.clear()
  const data=[]
  const output=document.createElement('canvas')
  output.width=640
  output.height=360
  const ctx=output.getContext('2d')
  try {
    renderer.setViewport(0,canvas.height-360,640,360)
    renderer.setScissor(0,canvas.height-360,640,360)
    renderer.setScissorTest(true)
    const labels = {forest:['normal','smoke','fire','both','interference'],
      power:['normal','tower'],slide:['normal','blocked']}[suite]
    for(const label of labels) {
      smoke.visible=label==='smoke'||label==='both'
      fire.visible=label==='fire'||label==='both'
      mist.visible=label==='interference'
      if (label==='tower') buildings.toggleTower()
      buildings.debris.visible=label==='blocked'
      const [x,z]=suite==='power'?towers[13]:suite==='slide'?slideSite:fire.visible?fireSite:smokeSite
      const y=height(x,z)
      for (let i=0;i<(alternate?6:12);i++) {
        update(drones,(alternate?9:2)+i*.4,weather)
        const angle=alternate?(i+.27)*Math.PI/3:i*Math.PI/6
        const r=alternate?87+(i%3)*16:suite==='power'?52+(i%3)*5:64+12*(i%4)
        const altitude=alternate?66+(i%3)*14:suite==='power'?28+4*(i%4):46+(i%3)*13
        cam.position.set(x+Math.cos(angle)*r, y+altitude, z+Math.sin(angle)*r)
        cam.lookAt(x,y+(suite==='power'?21:smoke.visible?26:14),z)
        visibleFrom(cam)
        renderer.render(scene,cam)
        ctx.drawImage(canvas,0,0,640,360,0,0,640,360)
        data.push({label,image:output.toDataURL('image/jpeg',.9).split(',')[1]})
      }
    }
    return data
  } finally {
    ;[smoke,fire,mist].forEach((g,i)=>{g.position.copy(saved[i].position);g.visible=saved[i].visible})
    if(buildings.tilted!==savedTower) buildings.toggleTower()
    buildings.debris.visible=savedSlide
    renderer.setScissorTest(false)
    renderer.setViewport(0,0,canvas.width,canvas.height)
    streams.forEach(s=>s.force=true)
  }
}
