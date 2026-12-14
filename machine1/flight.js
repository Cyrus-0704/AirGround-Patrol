import * as T from '/assets/three.module.js'
import {pilot} from '/assets/control.js'
import {weatherState} from '/assets/weather.js'
import {weatherControl} from '/assets/weather-control.js'
import {height, world, routes, towers, slideSite, base, waterLevel, patrolHeight, targetLabel} from '/assets/terrain.js'
import {Drone, rad} from './drone.js'
import {corridor} from '/assets/corridor.js'
import {routeHint,routeLayers} from '/assets/route-layers.js'
import {corridorMesh} from '/assets/airspace.js'
import {CameraStream} from './encoder.js'
import {instruments,viewHeading,moveOrbit} from './instruments.js'
import {buildScene, colors, fireSite, smokeSite} from './forest.js'

const el = id => document.getElementById(id)
const showInstruments = instruments(el('compass'),el('attitude'))
const modes = {AUTO:'巡航中', RETURN:'返航中', LANDED:'待起飞', HOVER:'悬停', MANUAL:'手动驾驶'}
const modeLabel=s=>s.mode!=='LANDED' || !s.landing ? modes[s.mode] : s.landing==='airport'?'已回场':'已着陆'
const drones = [1,2,3].map(id => new Drone(id))
world.corridor=corridor
world.homes=drones.map(d=>d.home)
let selected = 1
let view = 'chase'
let socket, video, status = {}, frameRate = 0, messageTimer, retired=false
const runId = crypto.randomUUID()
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
const controls = pilot(send, () => selected, 'local',undefined,undefined,()=>selectedDrone().state)
const skyControl = weatherControl(controls)
let weather=weatherState()
const selectedDrone = () => drones[selected - 1]
const streams = drones.map(({id}) => {
  const name = 'UAV-0' + id
  const row=document.createElement('button')
  row.className='uav'
  row.style.setProperty('--drone', colors[id-1])
  row.innerHTML='<strong>'+name+'</strong><small></small><span class="power"><i></i><span></span></span>'
  row.onclick=()=>select(id)
  el('fleet').append(row)
  const feed=document.createElement('button')
  feed.className='feed'
  feed.style.setProperty('--drone', colors[id-1])
  feed.innerHTML='<canvas></canvas><div><strong>'+name+'</strong><small></small></div>'
  feed.onclick=()=>select(id)
  el('streams').append(feed)
  return new CameraStream(feed.firstChild, id, runId, () => video, showCodec)
})
const rows=[...el('fleet').children], feeds=[...el('streams').children]
const cameras=streams.map(()=>new T.PerspectiveCamera(
  2*Math.atan(Math.tan(85*rad/2)*9/16)/rad,16/9,.15,5500))
for(const camera of cameras) camera.userData.stream=true
const mainCamera=new T.PerspectiveCamera(57,1,.15,5500)
const pin=el('waypointPin'), projected=new T.Vector3()
function locateWaypoint(drone) {
  const s=drone.state
  const [x,z]=drone.target
  const y=Math.max(waterLevel,height(x,z))+(s.homeLeg?1.1:patrolHeight(s.id))
  projected.set(x,y,z).project(mainCamera)
  pin.hidden=!scope.visible(s.id) || projected.z< -1 || projected.z>1 ||
    Math.abs(projected.x)>.94 || Math.abs(projected.y)>.76
  const label=targetLabel(s)
  if (pin.firstChild.textContent!==label) pin.firstChild.textContent=label
  if(pin.hidden) return
  pin.style.left=(1+projected.x)*50+'%'
  pin.style.top=(1-projected.y)*50+'%'
}
const orbit={angle:0,elevation:.28,radius:11}
const canvas=el('scene')
let renderer
try {
  renderer = new T.WebGLRenderer({canvas, antialias:false, powerPreference:'high-performance'})
  renderer.shadowMap.enabled=true
  renderer.shadowMap.type=T.PCFShadowMap
  renderer.shadowMap.autoUpdate=false
} catch(err) {
  el('loading').textContent='需要 WebGL 2。请开启浏览器图形加速后刷新。'
  throw err
}
const {scene,birds,particles,update,buildings,ready,visibleFrom,reflect}=buildScene()
// A separate scene uses the main camera depth buffer. No guide reaches the video encoder.
const guideScene=new T.Scene()
const guides=new Map()
const scope=routeLayers(['showGuide'],colors)
function drawGuide() {
  if (scope.mode==='none' || view==='first') return
  for(const d of drones) {
    let g=guides.get(d)
    const visible=scope.visible(d.id)
    if(g) g.visible=visible
    if(!visible) continue
    if(g?.userData.plan!==d.path) {
      if(g) {guideScene.remove(g);g.userData.dispose()}
      g=corridorMesh(d.route,d.home,colors[d.id-1],1,d.state.corridor.transfer)
      g.userData.plan=d.path
      guides.set(d,g)
      guideScene.add(g)
    }
    g.userData.highlight(scope.mode==='custom' || d.id===selected)
  }
  renderer.autoClear=false
  try { renderer.render(guideScene,mainCamera) }
  finally { renderer.autoClear=true }
}
let width=640,heightPx=360, lastFrame=performance.now(),fpsStart=lastFrame, frames=0
function resize() {
  const {clientWidth:w,clientHeight:h}=canvas
  if (!w || !h) return
  const ratio=Math.min(devicePixelRatio || 1, 1.3, 1720/w)
  renderer.setSize(Math.max(width,Math.round(w*ratio)),Math.max(heightPx,Math.round(h*ratio)),false)
  mainCamera.aspect=w/h
  mainCamera.updateProjectionMatrix()
}
new ResizeObserver(resize).observe(canvas)

function showCodec() {
  el('codec').textContent = streams.some(s=>s.fallback) ? 'H.264 · FFmpeg 转码' : 'H.264 · WebCodecs'
}
async function resolution() {
  // A small margin absorbs scheduling jitter. Stats always report actual decoded frames.
  const [size,fps=64]=el('resolution').value.split('-').map(Number)
  const high=size===720
  width=high?1280:640
  heightPx=high?720:360
  resize()
  await Promise.all(streams.map(s=>s.configure(width,heightPx,fps)))
  const start=performance.now()
  streams.forEach((s,i)=>{s.due=start+(fps>=60 ? 0 : i*s.period/3)})
  showCodec()
  el('resolution').blur()
}
el('resolution').onchange=resolution
function notice(message) {
  el('notice').textContent=message
  el('notice').hidden=false
  clearTimeout(messageTimer)
  messageTimer=setTimeout(()=>el('notice').hidden=true,3100)
}
function select(id) {
  if (selected!==id) {
    controls.release()
    pin.hidden=true
  }
  selected=id
  scope.select(id)
  document.documentElement.style.setProperty('--selected', colors[id-1])
  el('current').textContent='UAV-0'+id
  rows.forEach((row,i)=>{
    row.classList.toggle('active',i===id-1)
    feeds[i].classList.toggle('active',i===id-1)
  })
  refresh()
}
function setView(next) {
  pin.hidden=true
  view=next
  el('reticle').hidden=view!=='first'
  el('showGuide').hidden=view==='first'
  el('legend').textContent={first:'机载视角 · 方向键调整云台',chase:'拖动旋转视角，滚轮缩放',orbit:'自由观察 · 拖动旋转，滚轮缩放'}[next]
  for(const btn of el('views').children) btn.classList.toggle('active',btn.dataset.view===view)
  if(view==='chase') Object.assign(orbit,{angle:0,elevation:.28,radius:11})
  if(view==='orbit' && orbit.radius<50) Object.assign(orbit,{radius:118,elevation:.49,angle:.52})
  refresh()
}

function refresh() {
  const s=selectedDrone().state
  const c=s.corridor
  const hint=routeHint(s)
  el('airspace').classList.toggle('limit',!hint && !!c.warning)
  el('airspace').textContent=c.free ? hint : (hint || c.warning || (c.transfer?'转场走廊':'航线走廊'))+
    '  ·  横向余量 '+Math.max(0,Math.round(c.margin))+' m  ·  离地 '+Number(c.floor.toFixed(1))+'–'+c.ceiling+' m'
  skyControl.update(weather, retired || socket?.readyState!==WebSocket.OPEN)
  refreshInstruments(s)
  const owner=status.owners?.[selected-1]
  el('altitude').textContent=s.altitude.toFixed(1)
  el('speed').textContent=s.speed.toFixed(1)
  el('yaw').textContent=Math.round(s.yaw)%360
  el('angle').textContent=Math.round(s.gimbal)
  el('mode').textContent=s.takingOff?'起飞中':s.boost?'手动加速':modeLabel(s)
  el('pilot').textContent=owner==='local' ? '本地驾驶' : owner==='remote' ? '远程驾驶' : '未接管'
  el('pilot').classList.toggle('taken',Boolean(owner))
  el('manual').textContent=owner==='local' ? '释放控制' : owner==='remote' ? '远程驾驶中' : '手动驾驶'
  el('manual').dataset.cmd=owner==='local'?'RELEASE_CONTROL':'TAKE_CONTROL'
  for (const btn of el('actions').children) btn.disabled=owner==='remote'
  el('connection').textContent=retired?'其他窗口正在飞行 · 刷新恢复':status.gateway?'已连接指挥中心':socket?.readyState===1?'本地运行 · 指挥端离线':'飞行端连接中'
  el('gateway').classList.toggle('online',!!status.gateway)
  el('clock').textContent=new Date().toLocaleTimeString('zh-CN',{hour12:false})
  drones.forEach(({state:d},i)=>{
    rows[i].querySelector('small').textContent=modeLabel(d)
    rows[i].querySelector('.power span').textContent=Math.round(d.battery)+'%'
    rows[i].style.setProperty('--charge',d.battery*.78+'%')
  })
}
function onCommand(msg) {
  if(msg.type==='SUPERSEDED') {
    retired=true
    controls.destroy()
    video?.close()
    socket?.close()
    return
  }
  if (msg.type==='STATUS') {
    status=msg
    for(const d of drones) {
      d.confirmOwner(status.owners?.[d.id-1],status.leases?.[d.id-1])
    }
    controls.update(status)
    return
  }
  if (msg.type==='NOTICE') return notice(msg.message)
  if (msg.type!=='CONTROL') return
  const drone=drones[msg.id-1]
  if(msg.cmd==='SET_WEATHER') {
    weather=weatherState(msg.preset,msg.speed,msg.direction)
    streams.forEach(s=>s.force=true)
  }
  else if(msg.cmd==='SET_MISSION' && Object.hasOwn(routes,msg.mission)) {
    world.mission=msg.mission
    world.routes=routes[msg.mission]
    el('mission').value=world.mission
    drones.forEach((d,i)=>{
      d.route=world.routes[i]
      d.state.mission=world.mission
    })
    send(world)
    streams.forEach(s=>s.force=true)
  }
  else if(msg.cmd==='TOGGLE_TOWER') buildings.toggleTower()
  else if(msg.cmd==='TOGGLE_SLIDE') buildings.debris.visible=!buildings.debris.visible
  else if(msg.cmd==='SPAWN_SMOKE') particles.smoke.visible=true
  else if(msg.cmd==='SPAWN_FIRE') particles.fire.visible=true
  else if(msg.cmd==='CLEAR_EVENT') {
    particles.fire.visible=particles.smoke.visible=false
    buildings.clear()
  }
  else if(msg.cmd==='KEYFRAME') streams.forEach(s=>s.force=true)
  else if(msg.cmd==='CAPTURE' && drone) streams[msg.id-1].capture=true
  else if(drone) {
    if(msg.cmd==='MANUAL_MOVE' && msg.owner==='local') return
    drone.control(msg)
    if(msg.cmd==='CAMERA_ROTATE' && msg.owner==='local' && drone===selectedDrone()) {
      orbit.angle=0
      orbit.elevation=view==='orbit' ? .49 : .28
    }
  }
}

function connect() {
  if(retired) return
  socket=new WebSocket('ws://'+location.host+'/ws')
  socket.onopen=()=>send(world)
  socket.onmessage=event=>onCommand(JSON.parse(event.data))
  socket.onclose=()=>{
    drones.forEach(d=>{if(d.lease!=null) d.stop()})
    status={}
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
  drones.forEach(({id})=>{if(status.owners?.[id-1]!=='remote') controls.command('AUTO_PATROL',id)})
  el('patrol').blur()
}
el('mission').onchange=e=>{
  controls.command('SET_MISSION',selected,{mission:e.target.value})
  e.target.blur()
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
  if (['Digit1','Digit2','Digit3'].includes(e.code)) select(Number(e.code.at(-1)))
  if (e.code==='KeyV') setView(({chase:'first',first:'orbit',orbit:'chase'})[view])
})
canvas.onpointerdown=e=>canvas.setPointerCapture(e.pointerId)
canvas.onpointermove=e=>{
  if(!canvas.hasPointerCapture(e.pointerId)||view==='first') return
  orbit.angle-=e.movementX*.006
  orbit.elevation=T.MathUtils.clamp(orbit.elevation+e.movementY*.006,-.17,1.5)
}
canvas.onwheel=e=>{
  if (view==='first') return
  e.preventDefault()
  orbit.radius=T.MathUtils.clamp(orbit.radius*Math.exp(e.deltaY*.001),6,620)
}
window.addEventListener('pagehide',()=>{
  retired=true
  controls.destroy()
  socket?.close()
  video?.close()
})
window.addEventListener('pageshow',e=>{if(e.persisted)location.reload()})
document.addEventListener('visibilitychange',()=>{if(document.hidden) controls.release()})

function onboard(camera,s) {
  camera.position.set(s.x,s.y-.36,s.z)
  camera.rotation.set(s.cameraPitch*rad,-(s.yaw+s.pan)*rad,s.cameraRoll*rad,'YXZ')
}
function refreshInstruments(s) {
  showInstruments(selectedDrone(),s.boost?'加速中':modeLabel(s),viewHeading(s,view,orbit.angle))
}
function externalView(s) {
  const angle=viewHeading(s,view,orbit.angle)*rad
  const tilt=orbit.elevation
  const dist=orbit.radius*Math.cos(tilt)
  const x=s.x-dist*Math.sin(angle),z=s.z+dist*Math.cos(angle)
  mainCamera.position.set(x, Math.max(height(x,z)+2, s.y+orbit.radius*Math.sin(tilt)), z)
  mainCamera.lookAt(s.x,s.y+(view==='chase' ? .68 : 0),s.z)
}
let nextShadow=0, nextTelemetry=0, nextInstruments=0
function render(now) {
  if (retired || now-lastFrame < 9) return
  // In high-rate mode avoid painting a redundant preview just before the
  // cameras are due. RAF and worker wake-ups share the same capture deadline.
  if (streams[0].fps>=60 && !streams.some(s=>s.ready && now+2>=s.due)) return
  const dt=Math.max(0,Math.min((now-lastFrame)/1000,.1))
  lastFrame=now
  for(const d of drones) {
    const leased=d.lease!=null
    d.step(dt,now,weather)
    if(leased && d.lease==null && status.owners?.[d.id-1]==='local')
      controls.release()
  }
  if(view!=='first' && status.owners?.[selected-1]==='local')
    moveOrbit(orbit,selectedDrone().pad,dt)
  update(drones, now*.001, weather)
  if(now>=nextShadow && drones.some(d=>Math.hypot(d.state.x-base[0],d.state.z-base[1])<75)){
    renderer.shadowMap.needsUpdate=true
    nextShadow=now+100
  }
  renderer.setViewport(0,canvas.height-heightPx,width,heightPx)
  renderer.setScissor(0,canvas.height-heightPx,width,heightPx)
  renderer.setScissorTest(true)
  streams.forEach((s,i)=>{
    if(!s.ready || now+2 < s.due) return
    onboard(cameras[i],drones[i].state)
    visibleFrom(cameras[i])
    birds[i].root.visible=false
    renderer.render(scene,cameras[i])
    birds[i].root.visible=true
    s.draw(canvas,drones[i].state,now)
  })
  renderer.setScissorTest(false)
  renderer.setViewport(0,0,canvas.width,canvas.height)
  // In a background tab only the three airborne views are consumed.
  if (!document.hidden) {
    const bird=birds[selected-1].root
    const state=selectedDrone().state
    bird.visible=view!=='first'
    if (view==='first') onboard(mainCamera,state)
    else externalView(state)
    visibleFrom(mainCamera)
    if (view!=='first') reflect(renderer,mainCamera,now)
    renderer.render(scene,mainCamera)
    drawGuide()
    // Keep the view-relative arrow responsive between 180 ms telemetry messages.
    if (now>=nextInstruments || pin.firstChild.textContent!==targetLabel(state)) {
      if(now<nextTelemetry) refreshInstruments(state)
      nextInstruments=now+40
    }
    locateWaypoint(selectedDrone())
    bird.visible=true
  }
  frames++
  if(now-fpsStart>=1000) {
    frameRate=Math.round(1000*frames/(now-fpsStart))
    el('fps').textContent=frameRate+' FPS'
    streams.forEach((s,i)=>{
      feeds[i].querySelector('small').textContent=Math.round(1000*s.sent/(now-fpsStart))+' FPS'
      s.sent=0
    })
    frames=0
    fpsStart=now
  }
  if (now<nextTelemetry) return
  nextTelemetry=now+180
  refresh()
  if (socket.readyState !== WebSocket.OPEN) return
  send({type:'TELEMETRY',run_id:runId,uavs:drones.map(d=>d.state),fps:frameRate,
    mission:world.mission,weather,observer:!document.hidden,scene:{smoke:particles.smoke.visible,fire:particles.fire.visible,
      tower:buildings.tilted,slide:buildings.debris.visible}})
}
select(1)
connect()
videos()
await resolution()
await ready
await renderer.compileAsync(scene,mainCamera)
el('loading').hidden=true
function animate() {
  requestAnimationFrame(animate)
  render(performance.now())
}
animate()
const cadence=new Worker('/machine1/cadence.js')
cadence.onmessage=()=>{
  cadence.postMessage(0)
  const t=performance.now()
  if (document.hidden || streams.some(s=>t+2>=s.due)) render(t)
}

// Side-by-side test captures use the same world, camera optics and particle materials as flight.
window.collectSamples=(suite='forest',alternate=false)=>{
  const cam=cameras[0].clone()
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
