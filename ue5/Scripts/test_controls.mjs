import {height,waterLevel} from '../../assets/terrain.js'
import {Drone} from '../../machine1/drone.js'
import {weatherState} from '../../assets/weather.js'
import {manualTick} from './controls.mjs'
import assert from 'node:assert/strict'
let n=0
for(const preset of ['clear','gust'])for(const yaw of [0,45,90,135,180,225,270,315])for(const view of [0,1,2])for(const pan of (view===1?[-120,-60,0,60,120]:[0])){
 const d=new Drone(1),s=d.state
 s.y+=90;s.altitude+=90;s.onGround=false
 d.control({cmd:'TAKE_CONTROL',lease:1,time:performance.now()})
 Object.assign(s,{yaw,pan,onGround:false})
 let seq=0
 for(const sign of [1,-1,1]){
  let travel=0
  for(let i=0;i<120;i++){
   const keys=[sign===1?'KeyD':'KeyA'],now=performance.now(),previous={x:s.x,z:s.z}
   manualTick(d,keys,view,++seq,now)
   d.step(1/60,now,weatherState(preset))
   assert.ok(Math.abs(s.y-Math.max(waterLevel,height(s.x,s.z))-s.altitude)<1e-5)
   const theta=(view===2?0:s.yaw+(view===1?s.pan:0))*Math.PI/180
   const dx=((s.x-previous.x)*Math.cos(theta)+(s.z-previous.z)*Math.sin(theta))*sign
   assert.ok(dx>=-1e-7,JSON.stringify({yaw,pan,view,sign,dx}))
   travel+=dx
  }
  assert.ok(travel>4,JSON.stringify({yaw,pan,view,sign,travel}))
  n++
 }
}
console.log('PASS',n,'screen-relative strafe and reversal cases')
const d=new Drone(1),s=d.state
d.control({cmd:'TAKE_CONTROL',lease:1,time:performance.now()})
Object.assign(s,{yaw:137,pan:90,onGround:false,altitude:78,y:s.y+76.9})
let min=Infinity
for(let i=0;i<420;i++){
 const now=performance.now(),keys=['ControlLeft',i<200?'KeyA':'KeyD']
 const start=s.x
 manualTick(d,keys,2,i+1,now)
 d.step(1/60,now,weatherState('clear'))
 assert.ok(Math.abs(s.y-Math.max(waterLevel,height(s.x,s.z))-s.altitude)<1e-5)
 assert.ok((s.x-start)*(i<200?-1:1)>=-1e-7)
 assert.ok(s.altitude>=1.099)
 min=Math.min(min,s.altitude)
}
assert.ok(min<20,min)
console.log('PASS descending strafe below tree height, minimum AGL',min.toFixed(2))
