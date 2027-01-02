import * as T from '/assets/three.module.js'
import {height, base, forestSite} from '/assets/terrain.js'
import {ids,colors,roverStations,UAV_COUNT,isGround} from '/assets/fleet.js'
import {stations,nearestStation,occupied} from '/assets/stations.js'
import {addWildlife} from './wildlife.js'
import {sampleWind} from '/assets/weather.js'
import {landscape,surface} from './landscape.js'
import {createEffects} from './effects.js'
import {thunder} from './wildfire.js'
import {baseDetails,substation} from './base.js'
import {attachAircraft, infrastructure} from './infrastructure.js'
import {rad} from './drone.js'

export {colors}
export const fireSite = forestSite
export const smokeSite = forestSite
const tau = Math.PI * 2
const mat = color => new T.MeshLambertMaterial({color})
let seed = 72341
function random() {
  seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
  return seed / 4294967296
}

function mesh(parent, geometry, material, x = 0, y = 0, z = 0) {
  const obj = new T.Mesh(geometry, material)
  obj.position.set(x, y, z)
  parent.add(obj)
  return obj
}

const unit = new T.BoxGeometry()
function box(parent, material, x, y, z, w, h, d) {
  const obj = mesh(parent, unit, material, x, y, z)
  obj.scale.set(w, h, d)
  return obj
}

function texture(size, paint) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  paint(canvas.getContext('2d'), size)
  const map = new T.CanvasTexture(canvas)
  map.colorSpace = T.SRGBColorSpace
  return map
}

function station(scene) {
  const [cx, cz] = base
  const pad = (code,visitor) => texture(256, ctx => {
    ctx.fillStyle = visitor?'#234c4b':'#48555b'
    ctx.fillRect(0,0,256,256)
    ctx.strokeStyle = visitor?'#64f6d5':'#eac777'
    ctx.lineWidth = 9
    ctx.beginPath()
    ctx.arc(128,128,103,0,tau)
    ctx.stroke()
    ctx.fillStyle = '#f0f2e4'
    ctx.font = 'bold 119px Arial'
    ctx.textAlign = 'center'
    ctx.fillText('H',128,151)
    ctx.font='bold 40px Consolas, monospace'
    ctx.fillStyle=visitor?'#87ffe0':'#ffcf6c'
    ctx.fillText(visitor?code:code.slice(1),128,202)
    for(let i=0;i<32;i++){
      const a=i*Math.PI/16
      ctx.save()
      ctx.translate(128,128)
      ctx.rotate(a)
      ctx.fillRect(-1.3,111,2.6,i%4===0?10:5)
      ctx.restore()
    }
    ctx.fillStyle='#09151e3d'
    for(let i=0;i<2500;i++) ctx.fillRect(random()*256,random()*256,.86,.85)
    ctx.lineWidth=.42
    ctx.strokeStyle='#1e2839'
    for(let i=0;i<=256;i+=64) {
      ctx.beginPath()
      ctx.moveTo(0,i)
      ctx.lineTo(256,i)
      ctx.moveTo(i,0)
      ctx.lineTo(i,256)
      ctx.stroke()
    }
  })
  const dark = mat(0x424e52), wood = mat(0x965733), glass = mat(0x254256)
  const boards=new Map()
  const busy=new T.MeshBasicMaterial({color:0xffb948})
  const slab=surface('asphalt_02.jpg')
  slab.repeat.set(4,3)
  const tarmac=new T.MeshLambertMaterial({map:slab,color:0x95a7af})
  const mark=new T.PlaneGeometry(5.9,5.9).rotateX(-Math.PI/2)
  const paint=mat(0xf0b454),white=mat(0xe0ebe9),lit=new T.MeshBasicMaterial({color:0x53ebbc})
  const aprons=stations.map((site,index)=>{
    const group=new T.Group()
    group.position.set(site.x,height(site.x,site.z),site.z)
    scene.add(group)
    const [width,depth]=site.size
    group.name=site.name
    const visitors=[]
    if(index) {
      box(group,tarmac,0,-.12,0,width,.46,depth)
      for(const end of [-1,1])box(group,white,0,.12,end*(depth/2-.55),width-1.1,.015,.08)
    }
    for(const {point:[px,pz],id,code} of site.pads) {
      if(!boards.has(code))boards.set(code,new T.MeshLambertMaterial({map:pad(code,!id)}))
      const x=px-site.x,z=pz-site.z
      box(group,dark,x,.18,z,6,.42,6)
      const sign=mesh(group,mark,boards.get(code),x,.4,z)
      sign.name=code
      sign.receiveShadow=true
      if(!id) {
        const lamp=box(group,lit,x,.16,z+Math.sign(z)*3.32,2.5,.05,.16)
        visitors.push({point:[px,pz],lamp})
      }
    }
    // Separate the shared charging lane from the numbered home pads.
    const divider=site.pads.at(-1).point[0]-site.x-(index?4:4.8)
    box(group,lit,divider,.123,0,.086,.009,depth-1.5)
    for(const side of [-1,1]) {
      const x=side*(index?width/2-1.6:21)
      box(group,white,x,1,0,1.6,2,4)
      box(group,paint,x,2.05,0,1.82,.22,4.24)
      for(let k=0;k<4;k++)box(group,lit,x-side*.83,1.48,-1.44+k*.96,.06,.17,.64)
    }
    group.userData.indicate=planes=>{
      for(const {point,lamp} of visitors)lamp.material=occupied(point,planes)?busy:lit
    }
    return group
  })
  for(const {x,z} of roverStations) {
    const y=height(x,z)
    box(scene,dark,x,y-.08,z,4,.18,5)
    for(const side of [-1,1]) box(scene,paint,x+side*1.17,y+.025,z,.09,.03,4)
    box(scene,white,x-3.4,y+.85,z+1.85,.64,1.7,1.85)
    box(scene,lit,x-3.4,y+1.73,z+1.85,.68,.08,1.87)
  }
  const x = cx - 28, z = cz - 21
  for (const a of [-2, 2]) for (const b of [-2,2]) box(scene, dark, x+a, 29, z+b, .28,18,.28)
  for (let i = 0; i < 5; ++i) {
    box(scene, dark, x,21+i*3.4,z,4.2,.14,4.2)
    for (const side of [-1,1]) box(scene,dark,x,22.7+i*3.4,z+2*side, .16,5.12,.16).rotation.z = (i%2 ? 1 : -1)*.87
  }
  box(scene, wood, x,37,z,7,.55,7)
  box(scene, glass, x,39,z,5,3.5,5)
  mesh(scene, new T.ConeGeometry(5,2,4), mat(0xa6492a), x,41.6,z).rotation.y = Math.PI / 4
  box(scene, dark,x,44,z,.12,6,.12)
  return aprons
}

function groundVehicle(scene) {
  const root=new T.Group()
  scene.add(root)
  const shadow=texture(64,ctx=>{
    const fill=ctx.createRadialGradient(32,32,9,32,32,32)
    fill.addColorStop(0,'#000a')
    fill.addColorStop(.64,'#0007')
    fill.addColorStop(1,'#0000')
    ctx.fillStyle=fill
    ctx.fillRect(0,0,64,64)
  })
  mesh(root,new T.PlaneGeometry(1.72,2.08).rotateX(-Math.PI/2),
    new T.MeshBasicMaterial({map:shadow,transparent:true,depthWrite:false}),0,.032,0)
  return {root,wheels:[],head:null}
}

function aircraft(scene) {
  const root = new T.Group()
  scene.add(root)
  const prop = new T.MeshBasicMaterial({color:0x263034,transparent:true,opacity:.13,side:T.DoubleSide,depthWrite:false})
  const rotors = []
  const black=new T.MeshLambertMaterial({color:0x20262d,transparent:true})
  for (const dx of [-1,1]) for(const dz of [-1,1]) {
    const x=1.55*dx,z=1.29*dz
    const disc = mesh(root,new T.CircleGeometry(1.04,30),prop,x,.321,z)
    disc.rotation.x = -Math.PI/2
    const blade=box(root,black,x,.324,z,2.04,.035,.12)
    blade.rotation.y=dx*.3+dz
    rotors.push({disc,blade})
  }
  const shadow=texture(128,ctx=>{
    const gr=ctx.createRadialGradient(64,64,0,64,64,64)
    gr.addColorStop(0,'#000c')
    gr.addColorStop(.5,'#0008')
    gr.addColorStop(1,'#0000')
    ctx.fillStyle=gr
    ctx.fillRect(0,0,128,128)
  })
  const contact=mesh(scene,new T.PlaneGeometry(5,4).rotateX(-Math.PI/2),
    new T.MeshBasicMaterial({map:shadow,transparent:true,depthWrite:false}))
  return {root,rotors,contact}
}

export function buildScene() {
  const scene = new T.Scene()
  scene.background = new T.Color('#b0d3ea')
  scene.fog = new T.FogExp2('#c2d3dc', .00064)
  const sun = new T.DirectionalLight('#ffe9bc', 2.18)
  sun.position.set(base[0]-62,112,base[1]-41)
  sun.target.position.set(base[0],20,base[1])
  sun.castShadow=true
  Object.assign(sun.shadow.camera,{left:-49,right:49,top:49,bottom:-49,near:25,far:210})
  sun.shadow.camera.updateProjectionMatrix()
  sun.shadow.mapSize.set(2048,2048)
  sun.shadow.normalBias=.025
  sun.shadow.bias=-.00025
  scene.add(sun.target)
  const skyLight=new T.HemisphereLight(0xe0f2ff, 0xa3a58b, 1.78)
  const clearAir=new T.Color('#bdcedb'), grayAir=new T.Color('#8999aa'),stormAir=new T.Color('#64768c')
  scene.add(sun,skyLight)
  const land = landscape(scene,random)
  const aprons=station(scene)
  const windsock=baseDetails(scene)
  substation(scene)
  const buildings=infrastructure(scene,random)
  const birds=ids.map(id=>isGround(id) ? groundVehicle(scene) : aircraft(scene))
  const wildlife=addWildlife(scene)
  const ready=Promise.all([attachAircraft(birds,colors,UAV_COUNT),wildlife.ready,land.ready])
  const particles = createEffects(scene,random)
  const storm=thunder(scene)
  buildings.debris.visible=true
  if(!buildings.tilted) buildings.toggleTower()
  const wind={offsetX:0,offsetZ:0}
  let previous=0
  function update(drones, time, weather, onStrike) {
    const dt=Math.min(.1,Math.max(0,time-previous))
    previous=time
    buildings.tower.update(dt)
    const incident=particles.incident
    const flash=storm.update(dt,weather,!incident.active,(x,z)=>{
      particles.ignite(x,z)
      for(const drone of drones) if(drone.state.mission==='forest') {
        drone.flash={point:[x+Math.random()*30-15,z+Math.random()*30-15],until:time+20}
        drone.navigator?.alert(x,z,time)
      }
    },onStrike)
    sampleWind(weather,incident.x,incident.z,42,time,wind)
    wind.offsetX+=dt*wind.windX
    wind.offsetZ+=dt*wind.windZ
    windsock(time,wind)
    const {rain,cloud,fog}=weather
    scene.fog.density=fog
    scene.fog.color.lerpColors(clearAir,grayAir,cloud*.46).lerp(stormAir,rain*.76).addScalar(flash*.36)
    const sunshine=1-T.MathUtils.smoothstep(cloud,.08,.62)
    sun.intensity=2.39*(1-.88*cloud)+.65*sunshine
    skyLight.intensity=1.72+.47*cloud-.69*rain+.17*sunshine+flash*2.1
    scene.environmentIntensity=.43-.18*cloud+.09*sunshine
    land.update(time,{...weather,...wind,flash})
    particles.animate(time,weather,wind,dt)
    land.conditions(buildings.debris.visible,particles.fire.visible,time,particles.fire.position,incident.active?incident.heat:1)
    wildlife.update(time,drones)
    const aircraft=drones.map(d=>d.state)
    for(const apron of aprons)apron.userData.indicate(aircraft)
    drones.forEach(({state:s,travel,turnTravel}, i) => {
      const {root,rotors,contact,wheels,head}=birds[i]
      root.position.set(s.x,s.y,s.z)
      root.rotation.set(s.pitch*rad,-s.yaw*rad,s.roll*rad,'YXZ')
      if(s.ground) {
        if(!head) return
        // Left and right wheels run in opposite directions on a pivot turn.
        for(const wheel of wheels) wheel.rotation.x=(wheel.position.x*turnTravel-travel)/wheel.position.y
        head.rotation.set(-s.gimbal*rad,-s.pan*rad,0,'YXZ')
        return
      }
      contact.visible=s.altitude<12 && nearestStation(s.x,s.z).pads.some(
        ({point:[x,z]})=>(x-s.x)**2+(z-s.z)**2<9)
      if(contact.visible)contact.position.set(s.x+.19*s.altitude,height(s.x,s.z)+.42,s.z+.16*s.altitude)
      contact.material.opacity=Math.min(1,1.4/s.altitude)
      contact.rotation.y=-s.yaw*rad
      for (const {disc,blade} of rotors) {
        const flying = !s.onGround && s.mode!=='LANDED' && s.mode!=='SWAP'
        disc.visible = flying
        blade.material.opacity=flying ? .18 : 1
        if (flying) {
          const direction=Math.sign(disc.position.x*disc.position.z)
          const lift=s.thrust-.003*s.pitch*Math.sign(disc.position.z)+.003*s.roll*Math.sign(disc.position.x)
          blade.rotation.y=direction*(time*61+Math.sin(time*7)*lift)+disc.position.z
        }
      }
    })
  }
  function visibleFrom(camera) {
    land.visibleFrom(camera)
    wildlife.visibleFrom(camera)
    for(const group of aprons) group.visible=group.position.distanceToSquared(camera.position)<1000**2
    for(const {root} of birds) root.visible=root.position.distanceToSquared(camera.position)<550**2
  }
  return {scene,birds,particles,update,buildings,wildlife,ready,visibleFrom,reflect:land.reflect}
}
