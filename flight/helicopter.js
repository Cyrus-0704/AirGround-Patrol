import * as T from '../assets/three.module.js'
import {mergeGeometries} from '../assets/BufferGeometryUtils.js'
import {base, height, halfExtent} from '../assets/terrain.js'
import {depot} from '../assets/stations.js'
import {sampleWind} from '../assets/weather.js'

const tau=2*Math.PI, rad=tau/360
const home=depot.helipad.map((n,i)=>base[i]+n)
export {home as firePad}
const floor=height(...home)+.14, parked=floor+1.96
const clamp=(n,a,b)=>Math.max(a,Math.min(b,n))
const labels={standby:'携水待命',takeoff:'起飞',outbound:'飞往火场',hover:'悬停校准',drop:'洒水灭火',
  return:'返航',landing:'降落',refill:'补水中'}
const vec=(...args)=>new T.Vector3(...args)

// Combine fixed surfaces once. The cabin, two rotors and water need no per-frame mesh creation.
function airframe(scene) {
  const root=new T.Group(),main=new T.Group(),tail=new T.Group()
  const red=0xeb321f, white=0xfff4da, gold=0xffbf22, ink=0x202c36, metal=0x76808a
  const up=vec(0,1,0), unit=new T.BoxGeometry()
  const parts=[]
  function paint(g,tint,x=0,y=0,z=0) {
    g.translate(x,y,z)
    const c=new T.Color(tint), data=new Float32Array(g.attributes.position.count*3)
    for(let i=0;i<data.length;i+=3)c.toArray(data,i)
    g.setAttribute('color',new T.BufferAttribute(data,3))
    parts.push(g.index?g.toNonIndexed():g)
  }
  function box(color,x,y,z,w,h,d,tilt=0) {
    paint(unit.clone().scale(w,h,d).rotateX(tilt),color,x,y,z)
  }
  function tube(color,a,b,r,tip=r,n=8) {
    const delta=vec(...b).sub(vec(...a)), span=delta.length()
    const g=new T.CylinderGeometry(tip,r,span,n)
    g.applyQuaternion(new T.Quaternion().setFromUnitVectors(up,delta.normalize()))
    paint(g,color,...vec(...a).lerp(vec(...b),.5).toArray())
  }
  function bake(group,roughness=.5) {
    const mesh=new T.Mesh(mergeGeometries(parts.splice(0)),new T.MeshStandardMaterial({
      vertexColors:true,roughness,metalness:.13,side:T.DoubleSide
    }))
    mesh.castShadow=mesh.receiveShadow=true
    group.add(mesh)
    return mesh
  }
  // The runway is south of the small UAV pads, clear of the cabin and mast.
  const pad=new T.Group()
  pad.position.set(home[0],floor,home[1])
  paint(new T.CylinderGeometry(9,9,.34,48),0x46525c,0,-.17,0)
  paint(new T.RingGeometry(7.55,7.9,48).rotateX(-Math.PI/2),gold,0,.015,0)
  for(const k of [-1,1])box(white,k*1.65,.02,0,.8,.025,6.5)
  box(white,0,.02,0,3,.025,.76)
  for(let i=0;i<12;i++)box(gold,8.6*Math.cos(i*tau/12),.12,8.6*Math.sin(i*tau/12),.35,.24,.35)
  bake(pad,.9)
  scene.add(pad,root)
  // Z stations give width, centre height and vertical radius, from nose to tail.
  const stations=[[-4.15,0,-.25,0],[-3.84,.76,-.19,.58],[-3.35,1.075,-.05,.92],
    [-2.47,1.22,.04,1.14],[-1.23,1.25,.035,1.17],[-.86,1.25,.035,1.17],
    [.42,1.25,.035,1.17],[.65,1.24,.05,1.16],[1.82,1.19,.09,1.05],
    [2.56,.96,.22,.88],[3.7,.61,.46,.58],[4.25,.46,.59,.43]]
  function rim(k,a,scale=1) {
    const [z,w,y,h]=stations[k],f=v=>Math.sign(v)*Math.abs(v)**.75
    return [w*scale*f(Math.sin(a)),y+h*scale*f(Math.cos(a)),z]
  }
  const windows={xyz:[],rgb:[]},shell={xyz:[],rgb:[]}
  for(let k=0;k<stations.length-1;k++)for(let j=-16;j<16;j++){
    const a=j*tau/32,b=(j+1)*tau/32
    const aIndex=Math.abs(j+.5)
    const glass=k===1?aIndex<7:k===2?aIndex<8:k===3?aIndex>=3 && aIndex<9:
      (k===5||k===7) && aIndex>=4 && aIndex<8
    const color=glass?0x1a4055:k===0?red:aIndex<3?white:aIndex===10.5?gold:
      aIndex===11.5?white:red
    const p=[rim(k,a),rim(k,b),rim(k+1,b),rim(k,a),rim(k+1,b),rim(k+1,a)]
    const c=new T.Color(color),face=glass?windows:shell
    for(const xyz of p) {face.xyz.push(...xyz);face.rgb.push(c.r,c.g,c.b)}
  }
  for(const data of [windows,shell]) {
    const g=new T.BufferGeometry()
    g.setAttribute('position',new T.Float32BufferAttribute(data.xyz,3))
    g.setAttribute('color',new T.Float32BufferAttribute(data.rgb,3))
    g.setAttribute('uv',new T.BufferAttribute(new Float32Array(2*data.xyz.length/3),2))
    g.computeVertexNormals()
    parts.push(g)
    if(data===windows)bake(root,.16)
  }
  tube(ink,[0,.4,-3.85],[0,.88,-3.35],.046)
  tube(ink,[0,.88,-3.35],[0,1.21,-2.47],.046)
  for(const side of [-1,1])tube(ink,rim(1,side*7*tau/32,1.015),rim(3,side*8*tau/32,1.02),.052)
  for(const side of [-1,1]){
    for(const k of [3,4,6,8])for(let j=2;j<10;j++)tube(ink,rim(k,side*j*tau/32,1.01),rim(k,side*(j+1)*tau/32,1.01),.037)
    box(ink,side*1.256,-.12,-.48,.041,.067,.33)
    box(white,side*1.26,.035,-1.05,.032,.87,.16)
    // Two engine nacelles and turbine outlets.
    tube(red,[side*.53,1.15,-1.35],[side*.53,1.29,1.83],.45,.39,16)
    tube(ink,[side*.53,1.16,-1.43],[side*.53,1.16,-1.32],.345)
    tube(metal,[side*.53,1.28,1.72],[side*.53,1.48,2.38],.31,.26,16)
    tube(ink,[side*.53,1.48,2.38],[side*.53,1.5,2.44],.219)
    for(let i=-2;i<=2;i++)box(ink,side*.971,1.27,.99+.13*i,.048,.265,.062,.23)
    tube(ink,[side*1.28,-1.89,-2.15],[side*1.28,-1.89,2.34],.07)
    tube(ink,[side*1.28,-1.89,-2.15],[side*1.28,-1.66,-2.66],.07)
    for(const z of [-1.4,1.52])tube(metal,[side*.78,-.64,z],[side*1.28,-1.9,z],.079)
    box(red,side*.84,-1.38,.06,.057,.22,3.53)
    for(const z of [-1.17,1.17])box(ink,side*.84,-1.35,z,.065,.61,.094)
    box(gold,side*1.76,.97,7.15,.12,.24,1.07)
    box(ink,side*1.13,-.79,-.14,.065,.055,2.82)
    tube(ink,[side*1.2,.22,-2.25],[side*1.53,-.06,-2.45],.025)
    box(metal,side*1.53,-.06,-2.45,.22,.27,.061)
    box(white,side*.97,-.53,-3.17,.19,.16,.28,.44)
  }
  // Long ventral tank with two discharge gates and a high tail fin.
  box(white,0,-1.24,.06,1.66,.76,3.48)
  box(ink,0,-1.64,.06,1.23,.07,2.72)
  for(const x of [-.33,.33])box(metal,x,-1.69,0,.51,.048,2.32)
  tube(red,[0,.58,4.1],[0,1.34,9.05],.48,.21,16)
  tube(gold,[0,.85,5.92],[0,.99,6.9],.396,.337,16)
  box(red,0,.96,7.15,3.55,.12,.88)
  box(red,0,1.93,8.96,.24,3.06,.9,.31)
  box(white,0,2.86,9.25,.26,.31,.92,.31)
  box(gold,0,3.26,9.38,.26,.43,.91,.31)
  tube(ink,[0,1,0],[0,2.17,0],.156)
  tube(metal,[0,1.75,0],[0,2.12,0],.25)
  box(ink,0,-.85,-3.34,.48,.19,.26)
  bake(root)
  main.position.y=2.12
  tail.position.set(.32,2.38,9.12)
  tail.rotation.order='ZXY'
  tail.rotation.z=-Math.PI/2
  root.add(main,tail)
  for(const [group,radius,width] of [[main,7.63,.36],[tail,1.4,.16]]) {
    for(let i=0;i<4;i++){
      const angle=i*Math.PI/2
      for(const [length,offset,color] of [[radius*.87,radius*.48,ink],[radius*.078,radius*.96,gold]]){
        paint(unit.clone().scale(length,.056,width).translate(offset,0,0).rotateY(angle),color)
      }
    }
    paint(new T.CylinderGeometry(width,width*1.1,width*.7,12),metal)
    bake(group)
    const disc=new T.Mesh(new T.CircleGeometry(radius,48).rotateX(-Math.PI/2),
      new T.MeshBasicMaterial({color:ink,transparent:true,opacity:0,side:T.DoubleSide,depthWrite:false}))
    group.add(disc)
  }
  const beacon=new T.Mesh(new T.SphereGeometry(.113,8,5),new T.MeshBasicMaterial({color:0xff3916}))
  beacon.position.set(0,3.52,9.43)
  beacon.visible=false
  root.add(beacon)
  return {root,main,tail,beacon}
}

// Track two-litre parcels through release, wind drift, impact and spray.
// The streak sizes use world metres so zoomed and ground cameras see the same fall.
const capacity=2000, litres=2, count=capacity/litres
function makeWater(scene) {
  const quad=new T.PlaneGeometry(), g=new T.InstancedBufferGeometry()
  g.setIndex(quad.index)
  g.setAttribute('position',quad.attributes.position)
  g.setAttribute('uv',quad.attributes.uv)
  const centres=new T.InstancedBufferAttribute(new Float32Array(4*count),4).setUsage(T.DynamicDrawUsage)
  const speeds=new T.InstancedBufferAttribute(new Float32Array(4*count),4).setUsage(T.DynamicDrawUsage)
  g.setAttribute('centre',centres)
  g.setAttribute('velocity',speeds)
  const mist=new T.Mesh(g,new T.ShaderMaterial({
    transparent:true,depthWrite:false,
    vertexShader:`
      attribute vec4 centre,velocity;
      varying vec2 st;
      varying float fade;
      void main(){
        vec4 q=viewMatrix*vec4(centre.xyz,1.);
        vec2 speed=(viewMatrix*vec4(velocity.xyz,0.)).xy;
        float stretch=length(speed);
        vec2 dir=stretch>.01?speed/stretch:vec2(0.,1.);
        q.xy+=vec2(dir.y,-dir.x)*position.x*centre.w+
              dir*position.y*(centre.w+.105*stretch);
        gl_Position=projectionMatrix*q;
        st=uv*2.-1.;
        fade=velocity.w;
      }`,
    fragmentShader:`
      varying vec2 st;
      varying float fade;
      void main(){
        float grain=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.00584))));
        float alpha=max(0.,1.-dot(st,st)+.25*(grain-.5));
        gl_FragColor=vec4(mix(vec3(.25,.53,.72),vec3(.8,.94,1.),alpha),fade*alpha);
        #include <colorspace_fragment>
      }`
  }))
  mist.frustumCulled=false
  mist.renderOrder=8
  mist.visible=false
  scene.add(mist)
  const parcels=[]
  const wind={}
  function step(dt,time,weather,fire,epoch) {
    let n=0,hits=0
    for(const p of parcels) {
      p.age+=dt
      if (p.spray>0) {
        p.spray-=dt
        if(p.spray<=0) continue
      }
      if(!p.spray) {
        sampleWind(weather,p.x,p.z,p.y-p.ground,time,wind)
        p.vx+=(wind.windX-p.vx)*.114*dt
        p.vz+=(wind.windZ-p.vz)*.114*dt
        p.vy+=(-9.81+(wind.windY-p.vy)*.13)*dt
      }
      p.x+=p.vx*dt
      p.z+=p.vz*dt
      p.y+=p.vy*dt
      if(!p.spray && p.y<p.ground+6){
        p.ground=height(p.x,p.z)
        if(p.y<=p.ground){
          if(fire?.active && fire.epoch===epoch && Math.hypot(fire.x-p.x,fire.z-p.z)<=12)hits+=litres
          p.y=p.ground+.15
          p.spray=.69
          p.vx*=.68
          p.vz*=.68
          p.vy=1.9
        }
      }
      centres.setXYZW(n,p.x,p.y,p.z,p.spray?5-p.spray*4:.48+.42*p.age)
      speeds.setXYZW(n,p.vx,p.vy,p.vz,p.spray?.16*p.spray:.42-.27*clamp(p.age/2.6,0,1))
      parcels[n++]=p
    }
    if(hits) fire.hit(hits)
    parcels.length=g.instanceCount=n
    mist.visible=n>0
    centres.needsUpdate=speeds.needsUpdate=true
  }
  function release(s,i){
    const angle=i*2.39996323, r=.06+.94*((i*29%37)/37)**1.55
    const dx=Math.cos(angle)*r,dz=Math.sin(angle)*r
    const cos=Math.cos(s.yaw*rad),sin=Math.sin(s.yaw*rad)
    parcels.push({x:s.x+dx*.48*cos-dz*sin,y:s.y-1.76,z:s.z+dz*cos+dx*.48*sin,
      vx:dx*1.4*cos-dz*2.15*sin,vz:dz*2.15*cos+dx*1.4*sin,
      vy:-4-(i%17)*.12,age:0,spray:0,ground:height(s.x,s.z)})
  }
  return {step,release,get falling(){return parcels.length>0}}
}

export function createHelicopter(scene) {
  const {root,main,tail,beacon}=airframe(scene)
  const water=makeWater(scene),wind={}
  const s={x:home[0],y:parked,z:home[1],yaw:0,phase:'standby',label:labels.standby,
    water:capacity,capacity,target:null,task_id:''}
  root.position.set(s.x,s.y,s.z)
  let epoch=0,run='',queued,elapsed=0,rpm=0,speed=0,climb=0
  let aim,bank=0,tilt=0
  function phase(key) {
    elapsed=0
    s.phase=key
    s.label=labels[key]
  }
  function ready(fire) {
    phase('standby')
    s.task_id=''
    if(queued && fire?.active && fire.epoch===queued.fire_epoch)dispatch(queued)
    queued=null
  }
  function dispatch(task) {
    if(task?.cmd!=='FIRE_RESPONSE' || !task.task_id || !Number.isInteger(task.fire_epoch) || task.fire_epoch<1 ||
      !Array.isArray(task.target) || task.target.length!==2 ||
      !task.target.every(n=>Number.isFinite(n) && Math.abs(n)<=halfExtent))return false
    if(task.run_id===run && task.fire_epoch<=epoch)return false
    if(s.phase!=='standby'){
      if(queued && queued.run_id===task.run_id && queued.fire_epoch>=task.fire_epoch)return false
      queued=task
      return true
    }
    run=task.run_id
    epoch=task.fire_epoch
    s.task_id=task.task_id
    s.target=task.target.slice()
    aim=s.target.slice()
    phase('takeoff')
    return true
  }
  function tick(dt,time,weather,fire) {
    elapsed+=dt
    const idle=s.phase==='standby'||s.phase==='refill'
    rpm=clamp(rpm+(idle?-.42:.73)*dt,0,1)
    if(idle) {
      if(s.phase==='refill') {
        s.water=Math.min(capacity,Math.floor(capacity*elapsed/6))
        if(s.water===capacity)ready(fire)
      }
      return
    }
    if(water.falling)water.step(dt,time,weather,fire,epoch)
    if(s.phase==='drop') {
      const left=capacity-litres*Math.min(count,Math.floor(count*elapsed/2.9))
      while(s.water>left){water.release(s,(capacity-s.water)/litres);s.water-=litres}
      if(!s.water && !water.falling)phase('return')
    } else if(s.phase!=='return' && s.phase!=='landing' && (!fire?.active || fire.epoch!==epoch)) {
      phase('return')
    }
    const landing=s.phase==='landing', back=landing || s.phase==='return'
    const target=back?home:aim
    const dx=target[0]-s.x,dz=target[1]-s.z,d=Math.hypot(dx,dz)
    const bearing=landing?0:d>.35?Math.atan2(dx,-dz)/rad:s.yaw
    const delta=(bearing-s.yaw+540)%360-180
    const turning=clamp(delta,-62*dt,62*dt)
    s.yaw=(s.yaw+turning+360)%360
    const over=height(s.x,s.z)
    const cruise=52
    const agl=back?cruise:34+18*clamp(d/90,0,1)
    const targetY=landing?parked:over+agl
    const gap=targetY-s.y
    const vy=rpm<.86?0:Math.sign(gap)*Math.min(10,Math.sqrt(6*Math.abs(gap)),Math.abs(gap)*1.9)
    climb+=clamp(vy-climb,-5*dt,5*dt)
    s.y+=climb*dt
    if(s.phase==='takeoff' && s.y-over>=36){
      // The bulk water has a much smaller lateral acceleration than rain.
      // Offset the hover point upwind using the predicted fall time.
      const [x,z]=s.target
      sampleWind(weather,x,z,20,time,wind)
      const drift=.30
      aim=[x-drift*(.72*(weather?.windX||0)+.28*wind.windX),z-drift*(.72*(weather?.windZ||0)+.28*wind.windZ)]
      phase('outbound')
    }
    const moving=s.phase==='outbound'||s.phase==='return'
    const goal=moving && Math.abs(delta)<35 ? Math.min(29,Math.sqrt(10*d),1.7*d):0
    const accel=clamp((goal-speed)/dt,-6.8,5.8)
    speed+=accel*dt
    if(d>0) {
      const f=Math.min(1,speed*dt/d)
      s.x+=f*dx
      s.z+=f*dz
    }
    tilt+=(-.029*accel-.003*speed-tilt)*dt*3.1
    bank+=(-.0026*turning/dt*speed/29-bank)*dt*3.1
    if(moving && d<.18 && speed<.38)phase(back?'landing':'hover')
    if(s.phase==='hover' && elapsed>1.1 && Math.abs(gap)<.35)phase('drop')
    if(landing && Math.abs(gap)<.04 && Math.abs(climb)<.1){
      s.x=home[0];s.z=home[1];s.y=parked;s.yaw=0
      speed=climb=tilt=bank=0
      s.target=null
      if(s.water<capacity)phase('refill')
      else ready(fire)
    }
  }
  function update(dt,time,weather,fire) {
    if(dt<=0 || !Number.isFinite(dt))return
    if(s.phase==='standby' && rpm===0)return
    // Independent of the display frame rate, including after switching camera.
    const steps=Math.ceil(dt*60)
    for(let i=1;i<=steps;i++)tick(dt/steps,time-dt+dt*i/steps,weather,fire)
    root.position.set(s.x,s.y,s.z)
    root.rotation.set(tilt,-s.yaw*rad,bank,'YXZ')
    main.rotation.y+=rpm*dt*32
    tail.rotation.y-=rpm*dt*138
    for(const rotor of [main,tail])rotor.children[1].material.opacity=.13*rpm
    beacon.visible=rpm>0 && time%1<.19
  }
  return {state:s,root,dispatch,update}
}
