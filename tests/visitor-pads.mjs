import assert from 'node:assert/strict'
import {stations,homeFor,nearestStation,occupied,stationLabel} from '../assets/stations.js'
import {world,height,targetLabel} from '../assets/terrain.js'
import {UAV_COUNT} from '../assets/fleet.js'
import {Drone} from '../machine1/drone.js'
import {swapPlanner} from '../machine1/patrol.js'
import {airTraffic} from '../machine1/traffic.js'
import {weatherState} from '../assets/weather.js'

const expected=[[1,2,3,15,17,25],[4],[12,16,18,24],[5,6,14,21,22],[19,20],[7,23],[13,26],[9],[8,10,11]]
const ids=Array.from({length:UAV_COUNT},(_,i)=>i+1)
const storm=weatherState('rain')
function inbound(id,site,side=-1) {
  const d=new Drone(id),x=site.x+55,z=site.z+side*60
  Object.assign(d.state,{mode:'HOVER',x,z,altitude:78,y:height(x,z)+78,onGround:false,battery:18})
  return d
}
for(const [i,site] of stations.entries()) {
  const residents=site.pads.filter(p=>p.id)
  assert.deepEqual(residents.map(p=>p.id),expected[i])
  for(const {id,point} of residents) {
    assert.deepEqual(world.homes[id-1],point)
    assert.deepEqual(homeFor(id),point)
    assert.equal(nearestStation(...point),site)
  }
  const others=ids.filter(id=>!expected[i].includes(id))
  const guests=others.slice(0,3).map(id=>inbound(id,site))
  const home=inbound(residents[0].id,site)
  const fleet=[...guests,home]
  swapPlanner(fleet)
  const states=fleet.map(d=>d.state)
  const plans=guests.map(d=>d.batteryPlan())
  assert(plans.every(p=>p.station===site && p.padCode==='V1'))
  // All three pilots saw the same free pad before any booking was committed.
  guests.forEach((d,j)=>d.checkBattery(plans[j]))
  const [a,b,c]=guests.map(d=>d.state)
  assert.equal(a.padCode,'V1')
  assert.equal(b.padCode,'V2')
  assert.equal(a.station,site.name)
  assert.equal(b.station,site.name)
  assert.notEqual(c.station,site.name)
  const alternate=stations.filter(p=>p!==site).sort((p,q)=>Math.hypot(p.x-c.x,p.z-c.z)-Math.hypot(q.x-c.x,q.z-c.z))[0]
  assert.equal(c.station,alternate.name)
  home.checkBattery()
  assert.deepEqual(home.state.pad,home.home)
  assert.equal(new Set(states.map(s=>s.pad.join())).size,4)
  assert(stationLabel(site,states,home.id,true).includes('客位余 0/2'))
  assert(targetLabel(a).includes('V1'))
  assert(targetLabel(b).includes('V2'))
  assert.equal(stationLabel({name:'原机坪'},states,1,true),'原机坪')
  // A fresh simulation has no reservations from a previous fleet.
  assert.equal(inbound(a.id,site).batteryPlan().padCode,'V1')
  console.log('PASS',site.name,residents.length,'residents, V1 / V2 and overflow to',alternate.name)
}

// Parked visitors still occupy a physical place after the battery is full.
// The pad becomes available only when the aircraft takes off and clears it.
{
  const site=stations[1],a=inbound(1,site),b=inbound(2,site),c=inbound(3,site)
  const traffic=airTraffic([a,b,c])
  swapPlanner([a,b,c])
  a.step(.05,0,storm)
  const pad=a.state.pad
  for(let i=1;i<=2000 && a.state.mode!=='LANDED';i++)a.step(.05,50*i,storm)
  assert.equal(a.state.swaps,1)
  assert.deepEqual([a.state.x,a.state.z],pad)
  assert.equal(a.state.mode,'LANDED')
  assert.equal(b.batteryPlan().padCode,'V2')
  b.checkBattery()
  assert.notEqual(c.batteryPlan().station,site)
  a.control({cmd:'AUTO_PATROL'})
  traffic(100)
  assert(a.state.waitLanding && a.state.onGround)
  assert(occupied(pad,[a.state]))
  for(let i=1;i<2000 && a.state.altitude<9;i++) {
    traffic(100+i*.05)
    a.step(.05,100000+i*50,storm)
    b.step(.05,100000+i*50,storm)
  }
  assert(a.state.altitude>=9)
  assert.deepEqual(c.batteryPlan().pad,pad)
  console.log('PASS parked visitor held through approach queue and released after takeoff')
}

// A manual aircraft can occupy a booked pad. Reassign the incoming vehicle
// without losing its original patrol checkpoint or moving the manual craft.
{
  const site=stations[3],a=inbound(1,site),b=inbound(2,site)
  swapPlanner([a,b])
  a.control({cmd:'AUTO_PATROL'})
  a.checkBattery()
  const point=a.interruption.point.slice()
  const [x,z]=a.state.pad
  Object.assign(b.state,{x,z,y:height(x,z)+1.1,altitude:1.1,mode:'LANDED',onGround:true,battery:100})
  a.checkBattery()
  assert.equal(a.state.padCode,'V2')
  assert.deepEqual(a.interruption.point,point)
  assert.deepEqual([b.state.x,b.state.z],[x,z])
  for(let i=1;i<3200 && !a.state.reentry;i++)a.step(.05,i*50,storm)
  assert.deepEqual(a.state.reentry,point)
  assert(!occupied(a.home,[a.state]))
  console.log('PASS obstructed approach rerouted, interrupted leg retained')
}
