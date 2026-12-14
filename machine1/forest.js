import * as T from '/assets/three.module.js'
import {height, base, forestSite} from '/assets/terrain.js'
import {sampleWind} from '/assets/weather.js'
import {landscape} from './landscape.js'
import {createEffects} from './effects.js'
import {baseDetails,substation} from './base.js'
import {attachAircraft, infrastructure} from './infrastructure.js'
import {rad} from './drone.js'

export const colors = ['#37dbae', '#ffb555', '#6eb9ff']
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
  const pad = id => texture(1024, ctx => {
    ctx.scale(4,4)
    ctx.fillStyle = '#48555b'
    ctx.fillRect(0,0,256,256)
    ctx.strokeStyle = '#eac777'
    ctx.lineWidth = 9
    ctx.beginPath()
    ctx.arc(128,128,103,0,tau)
    ctx.stroke()
    ctx.fillStyle = '#f0f2e4'
    ctx.font = 'bold 119px Arial'
    ctx.textAlign = 'center'
    ctx.fillText('H',128,155)
    ctx.font='bold 32px Consolas, monospace'
    ctx.fillStyle='#ffcf6c'
    ctx.fillText('0'+id,128,202)
    for(let i=0;i<32;i++){
      const a=i*Math.PI/16
      ctx.save()
      ctx.translate(128,128)
      ctx.rotate(a)
      ctx.fillRect(-1.3,111,2.6,i%4===0?10:5)
      ctx.restore()
    }
    ctx.fillStyle='#09151e3d'
    for(let i=0;i<36000;i++) ctx.fillRect(random()*256,random()*256,.86,.85)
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
  for (let i = -1; i <= 1; i++) {
    box(scene, dark, cx + i * 13, 20.18, cz, 11, .42, 11)
    const mark=pad(i+2)
    mark.anisotropy=8
    mesh(scene, new T.PlaneGeometry(10.7,10.7).rotateX(-Math.PI/2), new T.MeshLambertMaterial({map:mark}),
      cx + i * 13, 20.4, cz).receiveShadow=true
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
  const clearAir=new T.Color('#bdcedb'), grayAir=new T.Color('#8999aa')
  scene.add(sun,skyLight)
  const land = landscape(scene,random)
  station(scene)
  const windsock=baseDetails(scene)
  substation(scene)
  const buildings=infrastructure(scene,random)
  const birds = [1,2,3].map(()=>aircraft(scene))
  const ready=attachAircraft(birds,colors)
  const particles = createEffects(scene,random)
  const wind={offsetX:0,offsetZ:0}
  let previous=0
  function update(drones, time, weather) {
    const dt=Math.min(.1,Math.max(0,time-previous))
    previous=time
    sampleWind(weather,forestSite[0],forestSite[1],42,time,wind)
    wind.offsetX+=dt*wind.windX
    wind.offsetZ+=dt*wind.windZ
    windsock(time,wind)
    const {rain,cloud,fog}=weather
    scene.fog.density=fog
    scene.fog.color.lerpColors(clearAir,grayAir,cloud*.46+rain*.53)
    sun.intensity=2.39*(1-.88*cloud)
    skyLight.intensity=1.72+.47*cloud-.69*rain
    scene.environmentIntensity=.43-.18*cloud
    land.update(time,{...weather,...wind})
    land.conditions(buildings.debris.visible,particles.fire.visible,time)
    particles.animate(time,weather,wind,dt)
    drones.forEach(({state:s}, i) => {
      const {root,rotors,contact}=birds[i]
      contact.visible = s.altitude < 12 && Math.hypot(s.x - (base[0]+(i-1)*13),s.z-base[1])<5
      contact.position.set(s.x+.19*s.altitude,20.42,s.z+.16*s.altitude)
      contact.material.opacity=Math.min(1,1.4/s.altitude)
      contact.rotation.y=-s.yaw*rad
      root.position.set(s.x,s.y,s.z)
      root.rotation.set(s.pitch*rad,-s.yaw*rad,s.roll*rad,'YXZ')
      for (const {disc,blade} of rotors) {
        const flying = s.mode !== 'LANDED'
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
  return {scene, birds, particles, update, buildings, ready, visibleFrom:land.visibleFrom, reflect:land.reflect}
}
