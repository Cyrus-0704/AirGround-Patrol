import assert from 'node:assert/strict'
import {Rover} from '../machine1/rover.js'
import {ids,missions,vehicleName} from '../assets/fleet.js'
import {world,surfaceHeight as height} from '../assets/terrain.js'
import {routeHint} from '../assets/route-layers.js'
import {createSensors,sight} from '../machine1/sensors.js'

assert.equal(ids.length,31)
assert.equal(world.routes.length,31)
assert.equal(world.homes.length,31)
assert.equal(new Set(ids.map(vehicleName)).size,31)
assert.equal(vehicleName(10),'UAV-10')
assert.equal(vehicleName(31),'UGV-05')
for(const id of ids.slice(26)) {
  const d=new Rover(id), s=d.state
  assert(s.ground && s.mission===missions[id-1] && s.altitude===0)
  let t=0
  // Explicit near-object fixture for the ranging controller, independent of deployment.
  const site=[s.x+14,s.z-10]
  const position={x:site[0],z:site[1],y:height(...site)}
  s.yaw=54
  const actor={visible:true,position,userData:{person:s.mission==='rescue'}}
  const sensor=createSensors({wildlife:{root:{visible:true,children:[actor]}}})
  const step=()=>d.step(.05,t+=50,undefined,sensor)
  d.control({cmd:'AUTO_PATROL'})
  let views=0,tracked=0
  for (let i=0;i<800;i++) {
    position.x=site[0]+15*Math.sin(.006*i)
    position.z=site[1]+13*Math.cos(.005*i)
    position.y=height(position.x,position.z)
    step()
    assert.equal(s.y,height(s.x,s.z))
    if(!s.navigation.contact) continue
    tracked++
    const range=Math.hypot(position.x-s.x,position.z-s.z)
    if(range>=9 && range<=14 && sight(s,{...position,y:position.y+.85},48)) views++
  }
  // The follow-up has a 24 s limit. Confirm both a sustained near view and
  // release back to searching rather than trying to orbit the subject forever.
  assert(tracked>=400 && tracked<=490 && views>tracked*.72,'finite tracking at observation distance')
  assert(['search','scan'].includes(s.navigation.phase))
  assert(s.battery<100)
  const locked=()=>{
    const mode=s.mode
    for(const cmd of ['TAKE_CONTROL','RETURN_HOME','AUTO_PATROL','HOVER']) {
      d.control({cmd,lease:2})
      assert.equal(s.mode,mode)
      assert.equal(d.lease,null)
    }
  }
  s.battery=10
  step()
  assert.equal(s.mode,'DIVERT')
  assert(routeHint(s).includes(d.station.name))
  locked()
  for(let i=0;i<1200 && s.mode==='DIVERT';i++) step()
  assert.equal(s.mode,'SWAP')
  assert.deepEqual([s.x,s.z],d.home)
  assert(s.battery>0 && s.battery<10 && s.speed===0)
  locked()
  for(let i=0;i<165;i++) step()
  assert(s.mode==='AUTO' && s.battery>99 && s.swaps===1)
  for(let i=0;i<500;i++) step()
  d.control({cmd:'RETURN_HOME'})
  for(let i=0;i<950 && s.mode!=='LANDED';i++) step()
  assert.equal(s.mode,'LANDED')
  assert.deepEqual([s.x,s.z],d.home)
  console.log('PASS',vehicleName(id),s.mission,'search, tracking, diversion, swap, resume, return')
}

for (const local of [true,false]) {
  const d=new Rover(31),s=d.state
  d.control({cmd:'TAKE_CONTROL',lease:14})
  let seq=0
  function drive(count,keys) {
    for(let i=0;i<count;i++) {
      d.control({cmd:'MANUAL_MOVE',seq:++seq,lease:14,keys},local)
      d.step(.05,d.lastMove)
    }
  }
  const yaw=s.yaw
  drive(20,['KeyW','KeyD','ArrowRight'])
  assert(s.gear==='D' && s.speed>2 && s.yaw!==yaw && s.pan>40)
  drive(10,['Space','KeyW'])
  assert(s.brake && s.speed===0)
  drive(25,['KeyS','KeyA'])
  assert(s.gear==='R' && d.velocity<0)
  d.control({cmd:'MANUAL_MOVE',seq:seq+1,lease:13,keys:['KeyW']},local)
  assert(d.keys.has('KeyS'))
  for(let i=0;i<25;i++) d.step(.05,d.lastMove+501+i*50)
  assert(s.mode==='HOVER' && s.speed===0 && s.brake && d.lease===null)
  console.log('PASS',local?'local':'remote','forward, steer, camera, brake, reverse, stale lease and input timeout')
}
