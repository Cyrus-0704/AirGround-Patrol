import assert from 'node:assert/strict'
import {Drone} from '../machine1/drone.js'
import {viewHeading,moveOrbit} from '../machine1/instruments.js'
import {XboxPilot, readSticks} from '../assets/gamepad.js'
import {RouteSelection} from '../assets/route-layers.js'
import {base,routes,height} from '../assets/terrain.js'

const layers=new RouteSelection([1,2,3])
layers.selected=2
const visible=()=>layers.ids.filter(i=>layers.visible(i))
assert.deepEqual(visible(),[2])
layers.toggle(1,true);layers.toggle(2,false);layers.toggle(3,true)
assert.deepEqual(visible(),[1,3])
assert.equal(layers.selected,2)
layers.selected=1
assert.deepEqual(visible(),[1,3])
layers.choose('none');assert.deepEqual(visible(),[])
layers.choose('all');assert.deepEqual(visible(),[1,2,3])
layers.choose('custom');assert.deepEqual(visible(),[1,3])
layers.choose('selected');assert.deepEqual(visible(),[1])
console.log('PASS lane visibility independent of aircraft selection')

const pad={index:0,id:'Xbox',connected:true,mapping:'standard',axes:[0,0,0,0],
  buttons:Array.from({length:16},()=>({pressed:false,value:0}))}
const button=(i,value=1)=>{pad.buttons[i]={pressed:value>.5,value}}
const controller=new XboxPilot()
const craft=new Drone(1)
const s=craft.state
craft.route=[[s.x,s.z-1300],[s.x+800,s.z-1300],[s.x+800,s.z]]
s.yaw=0
let time=0,seq=0
function step(ms,device=pad) {
  let last
  for (let i=0;i<ms;i+=50) {
    const action=controller.poll(device,s,time,s.mode==='MANUAL')
    if(action) {
      craft.control({cmd:action,lease:3})
      last=action
    }
    if(s.mode==='MANUAL'){
      craft.control({cmd:'MANUAL_MOVE',seq:++seq,lease:3,keys:[],pad:controller.motion})
      craft.lastMove=time
    }
    craft.step(.05,time)
    time+=50
  }
  return last
}
pad.axes=[.08,-.06,-.05,.1]
assert(Object.values(readSticks(pad)).every(n=>n===0))
step(200)
button(0);step(300);button(0,0)
assert.equal(s.mode,'LANDED')
pad.axes=[1,0,-1,0]
step(2950)
assert.equal(s.mode,'LANDED')
pad.axes=[0,0,0,0]
step(50)
pad.axes=[.7,.7,-.7,.7]
step(3000)
assert.equal(s.mode,'LANDED')
assert.equal(step(50),'TAKE_CONTROL')
assert(s.takingOff)
step(8000)
assert(!s.takingOff && Math.abs(s.altitude-50)<.25)
assert(s.horizontalSpeed<.01 && s.gimbal===35 && s.pan===0)
pad.axes=[0,0,0,0];step(200)
console.log('PASS interrupted inward hold, diagonal 3-second launch and neutral gate')
button(0);step(2600);button(0,0)
assert(s.verticalSpeed>8 && s.altitude>60)
step(3200)
button(1);step(1200);button(1,0)
assert(s.verticalSpeed<0)
step(3200)
pad.axes=[0,0,.7,-.7];step(500)
assert(s.pan>10 && s.gimbal<25 && s.horizontalSpeed===0 && s.yaw===0)
const view=[s.pan,s.gimbal]
pad.axes=[0,0,0,0]
button(5);step(600);button(5,0);step(500)
assert(s.yaw>25 && s.yaw<45)
button(4);step(600);button(4,0);step(500)
assert(Math.min(s.yaw,360-s.yaw)<.01)
console.log('PASS A/B vertical, right stick gimbal, RB/LB yaw')
pad.axes=[0,-.5,0,0]
step(4800)
const gentle=s.horizontalSpeed
assert(gentle>1 && gentle<11)
pad.axes[1]=-1
step(4700)
const full=s.horizontalSpeed
assert(full>20 && full<23 && s.z<craft.home[1])
assert.deepEqual([s.pan,s.gimbal],view)
const heading=s.yaw
pad.axes[2]=.8
button(11)
assert.equal(step(50),'CAMERA_ROTATE')
assert.equal(step(400),undefined)
assert.equal(s.mode,'MANUAL')
assert.equal(s.yaw,heading)
assert.equal(s.pan,0)
assert.equal(s.gimbal,35)
assert.equal(controller.motion.forward,1)
assert(s.horizontalSpeed>20)
button(11,0);step(200)
assert(s.pan>0)
pad.axes[2]=0
button(11);assert.equal(step(50),'CAMERA_ROTATE')
button(11,0);step(50)
assert.equal(s.pan,0)
console.log('PASS R3 resets once per click, preserves flight and allows subsequent panning')
button(7);step(5600)
const boosted=s.horizontalSpeed
assert(boosted>41 && s.boost)
button(6,.5);step(7600)
assert(!s.boost && s.horizontalSpeed<13)
button(6);step(6800)
assert(s.horizontalSpeed<.1)
console.log('PASS left stick / RT / LT speeds', [gentle,full,boosted,s.horizontalSpeed].map(n=>n.toFixed(2)))
pad.axes[1]=0
button(6,0);button(7,0);step(500)
button(3);assert.equal(step(100),'AUTO_PATROL')
assert.equal(s.mode,'AUTO')
assert.equal(step(500),undefined)
button(3,0);step(100)
craft.control({cmd:'CAMERA_ROTATE',pan:-78,gimbal:12})
button(11);assert.equal(step(50),'CAMERA_ROTATE')
assert.equal(s.mode,'AUTO')
assert.equal(s.gimbal,35)
assert(Math.abs(viewHeading(s,'first',.55)-s.yaw)<1e-9)
assert(Math.abs(viewHeading(s,'chase',0)-s.yaw)<1e-9)
button(11,0);step(50)
console.log('PASS R3 aligns to aircraft heading during auto patrol without taking control')
button(2);assert.equal(step(100),'RETURN_HOME')
assert.equal(s.mode,'RETURN')
button(2,0);step(150)
pad.axes[0]=1
assert.equal(step(450),'TAKE_CONTROL')
assert(s.roll<0)
assert.equal(step(50,null),'RELEASE_CONTROL')
assert.equal(s.mode,'HOVER')
assert.equal(step(500),undefined)
assert.equal(s.mode,'HOVER')
console.log('PASS Y cruise, X return, manual re-entry, disconnect and neutral reconnect')

const low=new Drone(2)
const controller2=new XboxPilot()
// Keep the original downhill transect from the apron centre after reassigning berths.
low.state.x=base[0]
low.state.z=base[1]
low.state.y=height(...base)+1.1
const [downhillX,downhillZ]=routes.forest[1][0]
low.state.yaw=Math.atan2(downhillX-low.state.x,low.state.z-downhillZ)*180/Math.PI
low.state.altitude=40
low.state.y+=38.9
low.control({cmd:'TAKE_CONTROL',lease:7})
pad.axes=[0,-1,0,0]
button(1)
for (let n=0;n<150 && low.state.altitude>2;n++){
  // Flying downhill can increase ground clearance during an actual descent.
  const prior=low.state.y
  low.control({cmd:'MANUAL_MOVE',lease:7,seq:n,keys:[],pad:readSticks(pad)})
  low.lastMove=n*50
  low.step(.05,n*50)
  assert(low.state.y<=prior && low.state.altitude>=1.1)
}
assert(low.state.altitude<=2)
assert(Math.hypot(low.state.x-low.home[0],low.state.z-low.home[1])>42)
pad.axes[1]=0
for(let n=150;n<250;n++){
  low.control({cmd:'MANUAL_MOVE',lease:7,seq:n,keys:[],pad:readSticks(pad)})
  low.lastMove=n*50
  low.step(.05,n*50)
}
assert.equal(low.state.mode,'LANDED')
assert.equal(low.lease,null)
for(let i=0;i<60;i++)low.step(.05,16000+50*i)
assert.equal(low.state.mode,'LANDED')
pad.axes=[0,0,0,0];button(1,0)
controller2.poll(pad,low.state,0,false)
button(3)
assert.equal(controller2.poll(pad,low.state,50,false),undefined)
assert.equal(controller2.poll(pad,{...low.state,mode:'HOVER'},100,false),undefined)
console.log('PASS B plus left stick during descent; no Y launch after touchdown or disconnect')
const landingPoint=[low.state.x,low.state.z]
low.control({cmd:'TAKE_CONTROL',lease:8})
low.control({cmd:'MANUAL_MOVE',lease:8,seq:1,keys:[],pad:{takeoff:true}})
assert(low.state.takingOff)
low.step(.05,low.lastMove)
assert.deepEqual([low.state.x,low.state.z],landingPoint)
assert(low.state.altitude>1.1)
console.log('PASS manual touchdown away from base and relaunch at the landing point')

// Local motion can lead its echo. It never grants control or extends the timeout.
const coupled=new Drone(3)
coupled.state.altitude=60
coupled.state.y+=59
const move=(seq,forward,lease=27)=>({cmd:'MANUAL_MOVE',lease,seq,keys:[],pad:{forward}})
coupled.control(move(1,1),true)
assert.equal(coupled.pad,null)
coupled.control({cmd:'TAKE_CONTROL',lease:27})
coupled.control(move(1,1,26),true)
assert.equal(coupled.pad,null)
coupled.control(move(1,1),true)
assert.equal(coupled.pad.forward,1)
coupled.control(move(2,0),true)
coupled.control(move(1,1))
assert.equal(coupled.pad.forward,0)
const acknowledged=coupled.lastConfirmed
coupled.control(move(3,-1),true)
assert.equal(coupled.lastConfirmed,acknowledged)
coupled.step(.02,coupled.lastMove+501)
assert.equal(coupled.state.mode,'HOVER')
assert.equal(coupled.pad,null)
assert.equal(coupled.lease,27)
coupled.control(move(4,1,26))
assert.equal(coupled.state.mode,'HOVER')
coupled.control(move(4,0))
assert.equal(coupled.state.mode,'MANUAL')
coupled.step(.02,coupled.lastMove+1810)
assert.equal(coupled.lease,null)
coupled.control(move(5,1))
assert.equal(coupled.state.mode,'HOVER')
console.log('PASS local input, no stale echo, hold, recovery and lease expiry')

// A full minute of local control without a single echoed motion packet.
const originalClock=globalThis.performance
let tick=100
Object.defineProperty(globalThis,'performance',{value:{now:()=>tick},configurable:true})
try {
  coupled.control({cmd:'TAKE_CONTROL',lease:27,time:tick})
  for(let n=1;n<=1200;n++){
    tick+=50
    if(n%10===0)coupled.confirmOwner('local',27)
    coupled.control({...move(n,.1),time:tick},true)
    coupled.step(.05,tick)
    assert.equal(coupled.state.mode,'MANUAL')
    assert.equal(coupled.lease,27)
  }
  coupled.confirmOwner('remote',28)
  assert.equal(coupled.lease,null)
  assert.equal(coupled.state.mode,'HOVER')
} finally {
  Object.defineProperty(globalThis,'performance',{value:originalClock,configurable:true})
}
console.log('PASS 60 seconds local with ownership updates only, then revocation')

const orbit={angle:0,elevation:.28,radius:11}
const pose={yaw:42,pan:27,gimbal:65}
pad.axes=[0,-1,0,0]
for(let i=0;i<100;i++) moveOrbit(orbit,readSticks(pad),.05)
assert.deepEqual(orbit,{angle:0,elevation:.28,radius:11})
assert.equal(viewHeading(pose,'chase',orbit.angle),42)
assert.equal(viewHeading(pose,'first',orbit.angle),69)
pad.axes=[0,-1,1,0]
moveOrbit(orbit,readSticks(pad),1)
assert.equal(viewHeading(pose,'chase',orbit.angle),87)
const previous={...orbit}
moveOrbit(orbit,null,.1)
assert.deepEqual(orbit,previous)
console.log('PASS left stick does not import 27 degree gimbal pan, right stick turns chase camera')
