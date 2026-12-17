import assert from 'node:assert/strict'
import {Drone} from '../machine1/drone.js'
import {weatherState} from '../assets/weather.js'

// Same position, nose north, 12 s of full forward input, then eight seconds of braking.
function trial(direction,speed=13,fps=60,keys=false,brake=false) {
  const craft=new Drone(2), s=craft.state
  s.yaw=0
  s.y+=100
  s.altitude+=100
  craft.control({cmd:'TAKE_CONTROL',lease:1})
  const wind=weatherState('gust',speed,direction)
  const yaw=()=>((s.yaw+180)%360)-180
  const lateral=[]
  let result,peakYaw=0
  for(let i=1;i<=20*fps;i++) {
    const flying=i<=12*fps
    const input=keys ? {keys:flying?['KeyW']:[]} : {pad:flying?{forward:1}:brake?{forward:1,brake:1}:{}}
    craft.control({cmd:'MANUAL_MOVE',lease:1,seq:i,...input})
    craft.lastMove=i*1000/fps
    craft.step(1/fps,craft.lastMove,wind)
    assert(Math.abs(yaw())<=4.001 && Math.abs(s.yawRate)<=10.001)
    peakYaw=Math.max(peakYaw,Math.abs(yaw()))
    if(i>=7*fps && flying) lateral.push(craft.vx)
    if(i===12*fps) result={east:s.x-craft.home[0],north:craft.home[1]-s.z,charge:s.battery,peakYaw}
  }
  assert(s.horizontalSpeed<.4 && Math.abs(yaw())<.01)
  return {...result,variation:Math.max(...lateral)-Math.min(...lateral)}
}

const calm=trial(0,0),head=trial(0),tail=trial(180),east=trial(90),west=trial(270)
assert.equal(calm.east,0)
assert(head.north<calm.north-15 && tail.north>calm.north+15)
assert(head.charge<tail.charge)
assert(east.east< -20 && west.east>20 && east.variation>1.5)
assert(east.peakYaw>1)
assert.deepEqual(trial(90,13,60,true),east)
const reference=trial(90,18)
for(const fps of [20,60,144]){
  const storm=trial(90,18,fps,false,true)
  assert(storm.east<east.east && Math.abs(storm.east-reference.east)<.5)
}
console.log('PASS drift, yaw bounds, neutral sticks, full brake, keyboard and gamepad', {head,calm,tail,east,west})
