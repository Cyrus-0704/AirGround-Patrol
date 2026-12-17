import assert from 'node:assert/strict'
import {Drone} from '../machine1/drone.js'
import {airTraffic} from '../machine1/traffic.js'
import {swapPlanner,dispatcher} from '../machine1/patrol.js'
import {UAV_COUNT} from '../assets/fleet.js'
import {nearestStation,occupied} from '../assets/stations.js'
import {weatherState} from '../assets/weather.js'
import {targetLabel} from '../assets/terrain.js'

// Reproduce an approach to a visiting pad while the local team wants to leave.
{
  const landing=new Drone(4), one=new Drone(1), two=new Drone(2)
  const runway=airTraffic([landing,one,two])
  for(const d of [one,two])d.control({cmd:'AUTO_PATROL'})
  const pad=nearestStation(...one.home).pads.find(p=>p.code==='V1').point
  Object.assign(landing.state,{mode:'DIVERT',homeLeg:true,pad,x:pad[0]+100,z:pad[1],altitude:70})
  runway(1)
  for(const d of [one,two]) {
    d.step(.1,1000)
    assert(d.state.onGround && d.state.waitLanding && d.state.altitude===1.1)
  }
  landing.state.mode='SWAP'
  runway(2)
  assert(!one.state.onGround && two.state.onGround && two.state.launchWait===4)
  runway(6)
  assert(!two.state.onGround)
}
let seed=Number(process.argv[2]) || 1905
Math.random=()=>((seed=Math.imul(seed,1664525)+1013904223)>>>0)/4294967296
const fleet=Array.from({length:UAV_COUNT},(_,i)=>new Drone(i+1))
const plan=swapPlanner(fleet), traffic=airTraffic(fleet), assign=dispatcher(fleet), weather=weatherState(process.argv[4]||'rain')
for (const d of fleet)d.control({cmd:'AUTO_PATROL'})
let nearest=Infinity,encounter,peak=0,maxError=0,empty=0,minRescue=6,minRemaining=100,arrivals=0,planned=0,forced=0
const onDuty=d=>d.state.mode==='AUTO'&&!d.state.reentry
for(let k=1;k<=Number(process.argv[3]||30000);k++){
  traffic(k*.1)
  plan(k*.1)
  if(process.argv[5]) assign(k*.1)
  for(const d of fleet) {
    const s=d.state,point=s.reentry
    if(s.mode==='DIVERT' && !d.testCheckpoint) {
      const {point:[x,z],waypoint}=d.interruption
      const site=nearestStation(x,z)
      const selected=d.batteryPlan()
      assert.equal(s.station,selected.station.name)
      assert.deepEqual(s.pad,selected.pad)
      assert(!occupied(s.pad,d.aircraft,d.id))
      if(s.station!==site.name)
        assert(site.pads.filter(p=>!p.id || p.id===d.id).every(p=>occupied(p.point,d.aircraft,d.id)))
      d.testCheckpoint={x,z,waypoint,visited:d.coverage?.visited}
      if(s.plannedSwap)planned++
      else {
        forced++
        console.log('reserve transition',k/10,d.id,s.battery.toFixed(2),fleet.filter(p=>!onDuty(p)).map(p=>p.id))
      }
    }
    d.step(.1,k*100,weather,()=>process.argv[5] && s.id%2 && !d.searchArea && k%2000<40 ?
      {quality:1,x:s.x+77,z:s.z+32}:null)
    if(s.mode==='EMERGENCY' || s.mode==='LANDED')throw Error('unexpected landing '+d.id)
    minRemaining=Math.min(minRemaining,s.battery)
    if(s.reentry) {
      assert.equal(targetLabel(s),'续巡点')
      assert.deepEqual(d.target,s.reentry)
      assert.equal(s.waypoint,d.testCheckpoint.waypoint)
      assert.equal(d.coverage?.visited,d.testCheckpoint.visited)
    } else if(point) {
      const gap=Math.hypot(s.x-point[0],s.z-point[1])
      assert(gap<2.5,'rejoin error '+gap)
      maxError=Math.max(maxError,gap)
      arrivals++
      d.testCheckpoint=null
    }
  }
  for(const d of fleet) {
    const s=d.state
    if(s.altitude>8)for(let j=d.id;j<fleet.length;j++) {
      const q=fleet[j].state
      if(q.altitude<=8 || Math.abs(s.x-q.x)>nearest || Math.abs(s.z-q.z)>nearest)continue
      const gap=Math.hypot(s.x-q.x,s.y-q.y,s.z-q.z)
      if(gap<nearest){nearest=gap;encounter=[d.id,q.id,k/10]}
    }
  }
  const absent=fleet.filter(d=>!onDuty(d)).length
  peak=Math.max(peak,absent)
  const rescue=fleet.filter(d=>d.searchArea && onDuty(d)).length
  minRescue=Math.min(minRescue,rescue)
  for(let i=0;i<fleet.length;i+=2)if(!fleet[i].searchArea &&
      (!onDuty(fleet[i])||fleet[i].navigator?.order) &&
      (!onDuty(fleet[i+1])||fleet[i+1].navigator?.order))empty++
}
const swaps=fleet.map(d=>d.state.swaps)
console.log({nearest,encounter,planned,forced,arrivals,peak,empty,minRescue,minRemaining,maxError,swaps})
assert(swaps.every(n=>n>=2))
assert(nearest>6 && peak<=6 && empty===0 && minRescue>=4 && minRemaining>8)
console.log('PASS coordinated service, nearest pad and patrol handover',weather.preset)
