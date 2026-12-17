import assert from 'node:assert/strict'
import {weatherState,sampleWind,windLabel} from '../assets/weather.js'
import {Drone} from '../machine1/drone.js'
import {Rover} from '../machine1/rover.js'
import {surfaceHeight as height} from '../assets/terrain.js'

const storm=weatherState('gust',13,90), thunder=weatherState('rain')
const sample=(w,h,t)=>{const out={};sampleWind(w,168,516,h,t,out);return out}
const sequence=Array.from({length:600},(_,i)=>sample(storm,100,i/10))
const decaying=sequence.map((s,i)=>sample(storm,2,i/10))
assert.equal(new Set(sequence.map(s=>Math.round(s.windDir/45)%8)).size,8)
assert(sequence.some(s=>s.windX>3) && sequence.some(s=>s.windX< -10))
assert(sequence.reduce((sum,s)=>sum+s.windX,0)<-600*8)
assert(sequence.some(s=>s.windY>4 && windLabel(s).includes('↑')))
assert(sequence.some(s=>s.windY< -4 && windLabel(s).includes('↓')))
assert(sequence.some((s,i)=>s.windX*decaying[i].windX<0))
assert(Math.max(...sequence.map(s=>s.windSpeed))>Math.max(...decaying.map(s=>s.windSpeed)))
assert.equal(windLabel(sample(weatherState('rain',0),100,2)),'静风')
assert.equal(thunder.label,'雷暴')

function drive(vehicle,wind,manual=true) {
  const s=vehicle.state, {x,z}=s
  if(!s.ground){s.altitude+=100;s.y+=100}
  s.yaw=0
  const altitudes=[],slips=[]
  vehicle.control({cmd:manual?'TAKE_CONTROL':'HOVER',lease:2})
  for(let n=1;n<=240;n++){
    if(manual) vehicle.control({cmd:'MANUAL_MOVE',seq:n,lease:2,keys:['KeyW']})
    vehicle.lastMove=n*50
    vehicle.step(.05,n*50,wind)
    altitudes.push(s.y)
    if(s.ground) {
      assert.equal(s.y,height(s.x,s.z))
      slips.push(Math.abs(vehicle.slip))
    }
  }
  const result={east:s.x-x,north:z-s.z,yaw:(s.yaw+180)%360-180,
    heightRange:Math.max(...altitudes)-Math.min(...altitudes),slip:Math.max(0,...slips)}
  if(s.ground) {
    vehicle.control({cmd:'HOVER'})
    for(let i=0;i<50;i++)vehicle.step(.05,12050+i*50,wind)
    const stopped=[s.x,s.z,s.yaw]
    for(let i=0;i<100;i++)vehicle.step(.05,14550+i*50,wind)
    assert.deepEqual([s.x,s.z,s.yaw],stopped)
    assert.equal(s.speed,0)
  }
  return result
}

const air=drive(new Drone(2),storm),hold=drive(new Drone(2),storm,false)
assert(air.heightRange>4 && hold.heightRange<air.heightRange/3)
const rover=wind=>drive(new Rover(27),wind)
const east=rover(storm),west=rover(weatherState('gust',13,270)),still=rover(weatherState('clear',0))
assert(still.east===0 && still.yaw===0 && east.east< -5 && west.east>5)
assert(east.yaw< -5 && west.yaw>5 && east.slip>.3)
assert(rover(weatherState('gust',13,0)).north<still.north && rover(weatherState('gust',13,180)).north>still.north)
assert(rover(thunder).slip>.3 && drive(new Drone(2),thunder).heightRange>2)
console.log('PASS eight sectors, shear, vertical flow, brake hold and thunderstorm', {air,hold,east,west})
