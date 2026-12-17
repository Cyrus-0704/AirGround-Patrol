import assert from 'node:assert/strict'
import {Drone} from '../machine1/drone.js'
import {height,waterDistance,world} from '../assets/terrain.js'
import {stations,homeFor,nearestStation} from '../assets/stations.js'
import {weatherState} from '../assets/weather.js'

const ids=Array.from({length:26},(_,i)=>i+1)
assert.equal(new Set(ids.map(id=>nearestStation(...homeFor(id)))).size,9)
for (const station of stations) {
  const pads=station.pads.map(p=>p.point)
  for(const [i,[x,z]] of pads.entries()) {
    assert(waterDistance(x,z)>0 && height(x,z)===height(station.x,station.z))
    for(const [a,b] of pads.slice(i+1)) assert(Math.hypot(x-a,z-b)>6)
  }
}

function locked(d) {
  const mode=d.state.mode
  for(const cmd of ['TAKE_CONTROL','HOVER','RETURN_HOME','AUTO_PATROL','RELEASE_CONTROL']){
    d.control({cmd,lease:9})
    assert.equal(d.state.mode,mode)
    assert.equal(d.lease,null)
  }
}

// Run actual patrols until the simulated packs discharge, without forcing a threshold.
for(const id of ids) {
  const d=new Drone(id),s=d.state,wind=weatherState('gust',18,id*90%360)
  assert.deepEqual(d.home,world.homes[id-1])
  assert.equal(d.route,world.routes[id-1])
  let t=0
  const tick=()=>d.step(.05,t+=50,wind)
  d.control({cmd:'AUTO_PATROL'})
  let cruising=false
  while(s.mode==='AUTO' && t<1800000) {
    cruising ||= s.altitude>40 && Math.hypot(s.x-d.home[0],s.z-d.home[1])>40
    tick()
  }
  assert(cruising,'departed station during corridor patrol, aircraft '+id)
  assert.equal(s.mode,'DIVERT')
  assert(s.battery>=19.9)
  locked(d)
  const station=nearestStation(s.x,s.z), pad=s.pad
  assert(station.pads.some(p=>p.point===pad && p.code===s.padCode && (p.id===0||p.id===id)))
  const nextPoint=s.waypoint, interruption=d.interruption.point.slice()
  assert.equal(s.station,station.name)
  assert.deepEqual(d.target,pad)
  const before=s.battery,deadline=t+300000
  while(s.mode==='DIVERT' && t<deadline) tick()
  assert.equal(s.mode,'SWAP')
  assert.deepEqual([s.x,s.z],pad)
  assert(s.onGround && s.speed===0 && s.thrust===0)
  assert(s.battery>=10 && s.battery<before)
  const remaining=s.battery
  locked(d)
  for(let i=0;i<159;i++) tick()
  assert.equal(s.battery,remaining)
  tick()
  assert.deepEqual([s.mode,s.battery,s.swaps,s.swapSeconds,s.pad,s.station],['AUTO',100,1,0,null,null])
  assert.equal(s.waypoint,nextPoint)
  assert.deepEqual(d.target,interruption)
  assert.equal(d.path.at(-1).b,d.target)
  const rejoinDeadline=t+180000
  while(s.reentry && t<rejoinDeadline) tick()
  assert(!s.reentry)
  assert(Math.hypot(s.x-interruption[0],s.z-interruption[1])<2)
  if(!d.searchArea) assert.equal(d.target,d.route[nextPoint])
  for(let i=0;i<1200;i++) tick()
  assert(s.altitude>40 && s.battery<100)
  d.control({cmd:'RETURN_HOME'})
  // Account for the actual route home. A 30 km circuit can require more
  // than 500 seconds to return even at the full 23 m/s cruise setting.
  const turns=[...d.back.map(i=>d.route[i]),d.home]
  let last=[s.x,s.z],limit=t+42000
  for(const [x,z] of turns) {
    limit+=6000+1000*Math.hypot(x-last[0],z-last[1])/14
    last=[x,z]
  }
  while(t<limit && s.mode!=='LANDED')tick()
  assert.equal(s.mode,'LANDED')
  assert.deepEqual([s.x,s.z],d.home)
  console.log('PASS',id,station.name,'charge on arrival',remaining.toFixed(1),'%, resumed and returned')
}

// The long routes cannot be completed on one charge. Verify arrival at each
// waypoint in order across battery changes, not merely successful takeoffs.
for(const id of [7,8]) {
  const d=new Drone(id),s=d.state,w=weatherState('gust',18,90)
  d.control({cmd:'AUTO_PATROL'})
  const reached=[]
  for(let i=1;i<=30000 && reached.length<d.route.length;i++) {
    const mode=s.mode,j=s.waypoint
    d.step(.1,i*100,w)
    if(mode!=='AUTO' || s.mode!=='AUTO' || j===s.waypoint)continue
    const [x,z]=d.route[j]
    assert(Math.hypot(x-s.x,z-s.z)<18)
    reached.push(j)
  }
  assert.deepEqual(reached,[...d.route.keys()])
  assert(s.swaps>0)
  console.log('PASS',id,reached.length,'ordered destinations across',s.swaps,'battery swap(s)')
}

// A pilot outside their sector can use a visiting berth and stays parked after service.
const d=new Drone(2),s=d.state
const foreign=stations[3]
Object.assign(s,{x:foreign.x-160,z:foreign.z,altitude:80,y:height(foreign.x-160,foreign.z)+80,battery:15})
d.control({cmd:'TAKE_CONTROL',lease:9})
d.step(.05,0)
assert.equal(s.mode,'DIVERT')
locked(d)
for(let n=1;n<=2400 && s.mode!=='LANDED';n++) d.step(.05,50*n)
assert.deepEqual([s.mode,s.battery,s.swaps,s.landing],['LANDED',100,1,'station'])
assert(foreign.pads.some(p=>!p.id && p.point[0]===s.x && p.point[1]===s.z))
assert.deepEqual(d.home,homeFor(2))

for(const battery of [0,.5]){
  const craft=new Drone(1),p=craft.state
  craft.control({cmd:'AUTO_PATROL'})
  for(let i=0;i<350;i++) craft.step(.05,50*i)
  const start=p.altitude
  p.battery=battery
  craft.step(.05,17500)
  assert.equal(p.mode,'EMERGENCY')
  assert(p.altitude>start-1)
  locked(craft)
  if(!battery) assert.equal(p.thrust,0)
  for(let i=1;i<800 && p.mode!=='LANDED';i++) craft.step(.05,17500+50*i)
  assert.equal(p.mode,'LANDED')
  assert(p.battery>=0 && p.onGround && p.swaps===0)
  if(!battery) locked(craft)
}
console.log('PASS visiting manual aircraft, insufficient range and zero-power descent')
