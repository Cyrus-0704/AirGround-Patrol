import fs from 'node:fs'
import {fileURLToPath} from 'node:url'
import * as T from '../../assets/three.module.js'
import {GLTFLoader} from '../../assets/GLTFLoader.js'
import {world,height,surfaceHeight as ground,waterDistance,waterLevel,roadX,towerX,towers,villages,clearing,laneX,gridYard,debrisDepth,slideZ,forestSite} from '../../assets/terrain.js'
import {ids,isGround,vehicleName} from '../../assets/fleet.js'
import {weatherState} from '../../assets/weather.js'
import {Drone} from '../../machine1/drone.js'
import {Rover} from '../../machine1/rover.js'
import {airTraffic} from '../../machine1/traffic.js'
import {swapPlanner,dispatcher} from '../../machine1/patrol.js'
import {mapTrees} from '../../machine1/ground-path.js'
const out=fileURLToPath(new URL('../BuildData/',import.meta.url))
fs.mkdirSync(out,{recursive:true})
let seed=72341
const rnd=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296)
const save=(name,data)=>fs.writeFileSync(out+name+'.json',JSON.stringify(data,(_,v)=>typeof v==='number'?Math.round(v*100000)/100000:v))
const parts=[]
// Scene axes in metres: east, south, up. The editor converts them to centimetres.
class Mesh {
 constructor(){this.v=[];this.t=[]}
 p(x,y,h,c,u=x/12,v=y/12){return this.v.push([x,y,h,...c,u,v])-1}
 quad(a,b,c,d){this.t.push([a,c,b],[a,d,c])}
 box(x,y,h,w,d,z,c,yaw=0){this.shape(new T.BoxGeometry(w,d,z),x,y,h,c,yaw)}
 shape(g,x,y,h,c,yaw=0){
  const start=this.v.length,co=Math.cos(yaw),si=Math.sin(yaw),a=g.attributes.position
  for(let i=0;i<a.count;i++)this.p(x+a.getX(i)*co-a.getY(i)*si,y+a.getY(i)*co+a.getX(i)*si,h+a.getZ(i),c,g.attributes.uv.getX(i),g.attributes.uv.getY(i))
  for(let i=0;i<g.index.count;i+=3)this.t.push([0,2,1].map(j=>start+g.index.getX(i+j)))
 }
 beam(a,b,r,c,sides=5){
  const p=new T.Vector3(...a),q=new T.Vector3(...b),dir=q.clone().sub(p),mid=p.lerp(q,.5)
  if(dir.length()<.001)return
  const g=new T.CylinderGeometry(r,r,dir.length(),sides,1,true)
  g.applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0,1,0),dir.normalize()))
  this.shape(g,...mid.toArray(),c)
 }
 write(name,mat='Solid',folder='Structures',place=true){
  if(!this.t.length)return
  save(name,this);parts.push({name,mat,folder,place})
 }
}
const shade=(c,k)=>c.map(a=>Math.min(1,a*k))
const mix=(a,b,t)=>a.map((v,i)=>v+(b[i]-v)*Math.max(0,Math.min(1,t)))
const white=[.86,.88,.80],yellow=[1,.49,.035],dark=[.036,.05,.059],metal=[.26,.31,.32],red=[.78,.069,.021]
for(const [f,name] of [['linxun-uav','Aircraft'],['linxun-ugv','Rover'],['cottage','Lodge']]){
 const buf=fs.readFileSync(new URL('../../assets/nature/'+f+'.glb',import.meta.url))
 const glb=await new GLTFLoader().parseAsync(buf.buffer.slice(buf.byteOffset,buf.byteOffset+buf.length),'')
 const m=new Mesh()
 glb.scene.updateMatrixWorld(true)
 glb.scene.traverse(o=>{
  if(!o.isMesh)return
  const g=o.geometry,p=g.attributes.position,idx=g.index
  const c=o.material.name.includes('marking')?yellow:o.material.color.toArray(),start=m.v.length
  for(let i=0;i<p.count;i++){const v=new T.Vector3().fromBufferAttribute(p,i).applyMatrix4(o.matrixWorld);m.p(v.x,v.z,v.y,c)}
  for(let i=0;i<(idx?.count??p.count);i+=3)m.t.push([0,1,2].map(j=>start+(idx?idx.getX(i+j):i+j)))
 })
 if(name==='Aircraft')for(const dx of [-1,1])for(const dz of [-1,1]){
  const x=dx*1.55,z=dz*1.29

  m.box(x,z,.33,.19,.19,.09,dx>0?red:white)
 }
 m.write(name,'Solid','Fleet',false)
}
const rotor=new Mesh()
rotor.box(0,0,0,2.04,.12,.035,dark)
for(const s of [-1,1])rotor.box(s*.94,0,.004,.12,.125,.04,yellow)
rotor.write('Rotor','Solid','Fleet',false)
const cells=[], size=100, n=size+1
let treeCount=0
for(let i=0;i<6;i++)for(let j=0;j<6;j++){
 const x0=i*1000-3000,z0=j*1000-3000,land=new Mesh(),trees=new Mesh()
 for(let b=0;b<n;b++)for(let a=0;a<n;a++){
  const x=x0+a*10,z=z0+b*10,h=height(x,z),bank=waterDistance(x,z)
  const rough=Math.hypot(height(x+5,z)-height(x-5,z),height(x,z+5)-height(x,z-5))/10
  const patch=Math.sin(x/76)*Math.cos(z/92)+.44*Math.sin(x/41+z/30)
  let c=mix([.32,.355,.131],[.079,.177,.084],.55+.48*patch)
  c=mix(c,[.33,.315,.26],Math.max((rough-.27)*1.9,(h-350)/175))
  c=mix(c,[.58,.45,.26],1-bank/11)
  if(debrisDepth(x,z)>0)c=[.245,.114,.055]
  land.p(x,z,h,shade(c,.89+.21*rnd()))
  const k=a+b*n
  if(a&&b)land.t.push([k-n-1,k-1,k-n],[k-n,k-1,k])
 }
 land.write('Valley_'+i+j,'Ground','Terrain')
 for(let a=0;a<4600;a++){
  const x=x0+rnd()*1000,z=z0+rnd()*1000,h=ground(x,z)
  const patch=Math.sin(x/76)*Math.cos(z/92)+.44*Math.sin(x/41+z/30)
  if(patch+rnd()*1.25<.25||clearing(x,z)||waterDistance(x,z)<7||Math.abs(x-roadX(z))<9||Math.abs(x-towerX(z))<20||Math.hypot(x-168,z-516)<52||villages.some(v=>Math.hypot(x-v.x,z-v.z)<v.r)||Math.abs(x-gridYard[0])<40&&Math.abs(z-gridYard[1])<32||h<3||h>490+rnd()*70||debrisDepth(x,z)>-3||z>=1010&&z<=1810&&Math.abs(x-laneX(z))<7)continue
  const H=9+rnd()*12+patch*2,kind=Math.floor(rnd()*10),rot=rnd()*Math.PI,tint=shade([.76,1,.86],.7+rnd()*.42)
  const key=(Math.floor(x/300)+12)*30+Math.floor(z/300)+12
  cells[key]??={mesh:{geometry:{boundingSphere:{center:{x,z}},attributes:{tree:{array:[]}}}}}
  cells[key].mesh.geometry.attributes.tree.array.push(x,h,z,H)
  for(let k=0;k<3;k++){
   const ang=rot+k*Math.PI/3,dx=Math.cos(ang)*H*.404,dz=Math.sin(ang)*H*.404
   const t=trees.v.length,lo=kind*.1+.0008,hi=lo+.0984
   for(const [s,y,u,v] of [[-1,-.08,lo,.199],[1,-.08,hi,.199],[1,1.04,hi,.001],[-1,1.04,lo,.001]])trees.p(x+s*dx,z+s*dz,h+H*y,tint,u,v)
   trees.quad(t,t+1,t+2,t+3)
  }
  treeCount++
 }
 trees.write('Forest_'+i+j,'Canopy','Forest')
}
mapTrees(cells.filter(Boolean))
fs.writeFileSync(new URL('../Content/Python/trunks.json',import.meta.url),JSON.stringify(cells.filter(Boolean).map(({mesh:{geometry:g}})=>[g.boundingSphere.center.x,g.boundingSphere.center.z,g.attributes.tree.array.map((v,i)=>i%2===1?0:Math.round(v*100)/100)])))
const water=new Mesh()
for(let j=0;j<=60;j++)for(let i=0;i<=60;i++){
 const x=i*100-3000,z=j*100-3000,k=water.p(x,z,waterLevel,shade([.027,.247,.286],.8+rnd()*.3))
 if(i&&j)water.quad(k-62,k-61,k,k-1)
}
water.write('RiverAndLake','Water','Water')
const roads=new Mesh()
function road(fn,start,end,w){
 for(let z=start;z<=end;z+=2){
  const x=fn(z)
  for(const [a,b,c] of [[-w,-w+.4,white],[-w+.4,-.11,dark],[-.11,.11,z%12>=6?yellow:dark],[.11,w-.4,dark],[w-.4,w,white]]){
   const k=roads.v.length
   for(const [dx,dz] of [[a,0],[b,0],[b,2],[a,2]]){
    const X=fn(z+dz)+dx,Z=z+dz
    roads.p(X,Z,ground(X,Z)+.17,c)
   }
   roads.quad(k,k+1,k+2,k+3)
  }
 }
}
road(roadX,-3000,2998,5);road(laneX,1010,1808,3.5)
roads.write('AccessRoads')
const buildings=[],sites=new Mesh()
for(const s of world.stations){
 const h=height(s.x,s.z),[w,d]=s.size
 sites.box(s.x,s.z,h-.12,w,d,.44,[.23,.26,.27])
 for(const {point:[x,z],id} of s.pads){
  const c=id?yellow:white
  sites.box(x,z,h+.12,7.7,7.7,.05,dark)
  for(let i=0;i<28;i++){
   const a=i*Math.PI/14
   sites.box(x+3.39*Math.cos(a),z+3.39*Math.sin(a),h+.16,.18,.79,.035,c,a)
  }
  for(const dx of [-1,1])sites.box(x+dx,z,h+.17,.46,3.5,.03,white)
  sites.box(x,z,h+.17,1.7,.44,.03,white)
 }
 for(const dx of [-1,1])for(const dz of [-1,1]){
  const x=s.x+dx*w*.48,z=s.z+dz*d*.48
  sites.box(x,z,h+1,.16,.16,2,metal);sites.box(x,z,h+2,.38,.38,.27,yellow)
 }
 const X=s.x+w/2+4,Z=s.z
 sites.box(X,Z,h+3.7,.14,.14,7.5,white)
 for(let m=0;m<6;m++)sites.box(X+m*.45,Z,h+7-m*.11,.48,.8-m*.09,.8-m*.09,m%2?white:red)
 buildings.push([s.x,s.z-d/2-9,h,0])
}
for(const s of world.roverStations){const h=height(s.x,s.z);sites.box(s.x,s.z,h-.17,15,11,.42,metal);buildings.push([s.x+13,s.z,h,90])}
for(const v of villages)for(let i=-2;i<=2;i++)for(let j=-2;j<=2;j++){
 const x=v.x+i*19+rnd()*4,z=v.z+j*17+rnd()*5
 if(Math.abs(x-roadX(z))<13||Math.abs(x-laneX(z))<11||waterDistance(x,z)<10)continue
 buildings.push([x,z,ground(x,z),rnd()*15+(j%2?180:0)])
}
sites.write('FlightStations')
const power=new Mesh()
for(const [i,[x,z]] of towers.entries()){
 const h=ground(x,z)
 for(let a=0;a<4;a++){
  const point=(b,t)=>[x+Math.sign(Math.cos(b*Math.PI/2+.785))*(4-t*.108),z+Math.sign(Math.sin(b*Math.PI/2+.785))*(4-t*.108),h+t]
  power.beam(point(a,-2),point(a,32),.22,metal)
  for(let t=0;t<32;t+=4){power.beam(point(a,t),point(a+1,t+4),.105,metal);power.beam(point(a+1,t),point(a,t+4),.105,metal)}
 }
 for(const [y,w] of [[23,8],[29,6]]){
  power.box(x,z,h+y,2*w,.65,.45,metal)
  for(const s of [-1,1]){
   power.beam([x,z,h+y+3],[x+s*w,z,h+y],.145,metal)
   power.box(x+s*w,z,h+y-1,.31,2*.17,2,[.13,.32,.32])
   if(!i)continue
   const [px,pz]=towers[i-1],ph=ground(px,pz)
   const cable=t=>[px+(x-px)*t+s*w,pz+(z-pz)*t,ph+(h-ph)*t+y-2-4*t*(1-t)*5]
   for(let k=0;k<10;k++)power.beam(cable(k/10),cable((k+1)/10),.067,dark,3)
  }
 }
}
power.write('TransmissionGrid')
const [gx,gz]=gridYard,gh=height(gx,gz),yard=new Mesh()
yard.box(gx,gz,gh-.15,64,48,.5,metal)
for(let i=-2;i<=2;i++)for(let j=-1;j<=1;j++){
 const x=gx+i*11,z=gz+j*13
 yard.box(x,z,gh+2,6,4,4,[.18,.27,.29])
 for(let k=-1;k<=1;k++)yard.box(x+k*1.8,z,gh+5,.45,.45,2,dark)
}
yard.write('Substation')
const fleet=ids.map(id=>isGround(id)?new Rover(id):new Drone(id))
const weather=weatherState('clear'),tracks=fleet.map(d=>({name:vehicleName(d.id),id:d.id,keys:[]}))
const traffic=airTraffic(fleet),swap=swapPlanner(fleet),dispatch=dispatcher(fleet)
for(const d of fleet)d.control({cmd:'AUTO_PATROL'})
const duration=120,rate=5
for(let i=0;i<=duration*20;i++){
 traffic(i/20)
 for(const [k,d] of fleet.entries()){
 if(i)d.step(.05,i*50,weather)
 if(i%4===0){
  const s=d.state
  let yaw=s.yaw-90,prev=tracks[k].keys.at(-1)
  if(prev)yaw+=360*Math.round((prev[5]-yaw)/360)
  const key=[s.x,s.z,s.y,s.roll,s.pitch,yaw]
  if(!key.every(Number.isFinite))throw Error('Invalid pose '+d.id)
  tracks[k].keys.push(key)
 }
}
 swap(i/20);dispatch(i/20)
}
save('scene',{parts,tracks,rate,duration,buildings,treeCount,forestSite,world,waterLevel})
console.log({meshes:parts.length,treeCount,buildings:buildings.length,tracks:tracks.length,poses:tracks[0].keys.length})
