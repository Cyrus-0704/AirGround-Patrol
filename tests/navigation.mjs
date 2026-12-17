import assert from 'node:assert/strict'
import {assertPaired} from './paired.js'
import {Drone} from '../machine1/drone.js'
import {Rover} from '../machine1/rover.js'
import {createSensors} from '../machine1/sensors.js'
import {walker} from '../machine1/movement.js'
import {dispatcher} from '../machine1/patrol.js'
import {world,height,surfaceHeight,forestSite,riverX} from '../assets/terrain.js'
import {weatherState} from '../assets/weather.js'

let seed=781
Math.random=()=>((seed=Math.imul(seed,1664525)+1013904223)>>>0)/4294967296
const weather=weatherState('gust',15,90)
const fire={position:{},visible:false}
const particles={fire,smoke:{visible:false}},buildings={debris:{visible:true},tilted:true}
const actor={visible:true,position:{},userData:{}}
const sensor=createSensors({wildlife:{root:{visible:true,children:[actor]}},particles,buildings})
const step=(d,k,observe=sensor)=>d.step(.05,k*50,weather,observe)
const patrol=d=>d.control({cmd:'AUTO_PATROL'})

// Each pair covers the same loop in opposite directions even with no contacts.
for(const id of [1,3,5,7,11,13,15,17,19,21]){
  const a=new Drone(id),b=new Drone(id+1)
  assert(a.route.length>=3 && a.state.mission===b.state.mission)
  assertPaired(a.route,b.route)
  for(const d of [a,b]){
    patrol(d)
    for(let k=1;k<=900;k++)step(d,k,()=>null)
    const s=d.state
    assert(!s.navigation && !d.navigator && !s.survey.contact && s.altitude>40)
    assert.equal(s.survey.label,d===a?'正向巡航':'反向巡航')
    assert.equal(d.target,d.route[s.waypoint])
  }
}
console.log('PASS ten pairs keep opposite patrol directions and camera sweeps')

// Independently search unvisited ground without relying on a scenario's spawn.
{
  const d=new Rover(31),s=d.state,goals=new Set()
  patrol(d)
  let scanned=false
  for(let k=1;k<=3000;k++){
    step(d,k,()=>null)
    assert.equal(s.navigation.contact,null)
    scanned ||= s.navigation.phase==='scan'
    goals.add(s.navigation.target.join(','))
  }
  assert(scanned&&goals.size>3&&s.navigation.visited>2)
  console.log('PASS',goals.size,'autonomously selected destinations without a sighting')
}

// Stage a moving target in view. No live scene position is available to dispatch.
for(const d of [new Drone(8),new Drone(9),new Rover(28),new Rover(30)]) {
  const point=[340,-83],s=d.state
  const movement=walker(point,1.8)
  const altitude=s.ground?0:100
  const x=point[0],z=point[1]+(s.ground?15:54)
  Object.assign(s,{x,z,y:altitude+(s.ground?surfaceHeight(x,z):height(x,z)),altitude,yaw:0})
  actor.visible=true
  actor.userData.person=s.mission==='rescue'
  actor.position={x:point[0],y:surfaceHeight(...point),z:point[1]}
  patrol(d)
  s.gimbal=s.ground?3:60
  s.cameraPitch=-s.gimbal
  assert(sensor(s,0))
  actor.userData.person=!actor.userData.person
  assert(!sensor(s,0))
  actor.userData.person=!actor.userData.person
  const scout=new Drone(s.mission==='rescue'?10:7)
  patrol(scout)
  scout.state.survey={contact:[...point]}
  const allocate=dispatcher([scout,d])
  allocate(0)
  assert.equal(d.navigator.order.source,scout.id)
  let held=0,closest=Infinity,near=0
  for(let k=1;k<=270;k++) {
    movement.step(.05,[],[d])
    const {x,z}=movement.p
    actor.position={x,y:surfaceHeight(x,z),z}
    step(d,k)
    allocate(k*.05)
    if(!s.navigation?.contact)continue
    held++
    const gap=Math.hypot(x-s.x,z-s.z)
    closest=Math.min(closest,gap)
    if(s.ground?gap>6&&gap<16:gap>32&&gap<57)near++
  }
  assert(held>195 && near>155 && closest>3,JSON.stringify({id:d.id,held,near,closest}))
  actor.visible=false
  scout.state.survey.contact=null
  const seen=new Set()
  for(let k=271;k<=1050;k++) {
    step(d,k)
    allocate(k*.05)
    seen.add(s.navigation?.phase||'patrol')
    if(k>278)assert(!s.navigation?.contact && !s.survey?.contact)
  }
  for(const phase of ['predict','reacquire',s.ground||d.searchArea?'search':'patrol'])
    assert(seen.has(phase),d.id+' '+phase+' via '+[...seen])
  if(!s.ground && !d.searchArea){
    assert.equal(d.route,world.routes[d.id-1])
    if(s.corridor.transfer)assert.equal(d.path.at(-1).b,d.route[s.corridor.entry])
  }
  d.control({cmd:'TAKE_CONTROL',lease:7})
  d.step(.05,d.lastMove,weather,()=>assert.fail('automatic observation while driving'))
  assert(!s.navigation && !s.cameraFov)
  assert.equal(s.mode,'MANUAL')
  console.log('PASS',d.id,held,'tracking samples, closest',closest.toFixed(1),'m, loss and rejoin')
}

// A lightning cue only moves the gimbal. A separate visible plume is required.
for(const id of [1,2]){
  const d=new Drone(id),s=d.state
  patrol(d)
  fire.visible=false
  for(let k=1;k<=300;k++)step(d,k)
  const x=forestSite[0]+48,z=forestSite[1]-46
  d.flash={point:[x-7,z+10],until:35}
  for(let k=301;k<=320;k++)step(d,k)
  assert.equal(s.survey.contact,null)
  assert.equal(s.survey.label,'雷击排查')
  fire.position={x,z,y:height(x,z)}
  fire.visible=true
  let found=false
  for(let k=321;k<=700;k++) {
    step(d,k)
    const p=s.survey.contact
    if(p) {assert(Math.hypot(x-p[0],z-p[1])<6);found=true}
  }
  assert(found && !s.navigation)
  fire.visible=false
  for(let k=701;k<=725;k++)step(d,k)
  assert(!s.survey.contact && s.survey.label.endsWith('巡航'))
  console.log('PASS',id,'lightning alone produced no fire report, observed fire, continued patrol')
}

// Nearby idle ground camera first. Out-of-service or blocked assignments must
// never displace the scout or take control away from a pilot.
for(const kind of ['ground','wet','low','manual']){
  const scout=new Drone(7),backup=new Drone(8),car=new Rover(27),mismatch=new Rover(30)
  const fleet=[scout,car,backup,mismatch]
  fleet.forEach(patrol)
  const point=kind==='wet'?[riverX(400)+190,400]:[car.state.x+16,car.state.z]
  if(kind==='wet')Object.assign(car.state,{x:riverX(400)-190,z:400})
  if(kind==='low')car.state.battery=25
  if(kind==='manual')car.control({cmd:'TAKE_CONTROL',lease:19})
  scout.state.survey={contact:point}
  const allocate=dispatcher(fleet)
  allocate(1)
  const unit=kind==='ground'?car:backup
  assert.equal(unit.navigator?.order?.source,7,kind)
  assert(!scout.navigator && !mismatch.navigator.order)
  const order=unit.navigator.order
  allocate(2)
  assert.equal(unit.navigator.order,order)
  if(kind==='ground') {
    // A fast-moving return outside the merge radius must not detach a third unit.
    scout.state.survey.contact=[point[0]+120,point[1]]
    allocate(2.5)
    assert(!backup.navigator)
  }
  unit.control({cmd:'TAKE_CONTROL',lease:9})
  allocate(3)
  assert.equal(unit.state.mode,'MANUAL')
  assert(!unit.navigator?.order)
}
console.log('PASS dispatch priority, water exclusion, battery reserve, duplicate suppression and pilot override')

// Forced power service interrupts an active order and cannot be undone by
// stale task deadlines or fresh sightings while the unit is returning.
for(const unit of [new Drone(2),new Rover(30)]) {
  const source=new Drone(unit.state.ground?9:1)
  const s=unit.state,allocate=dispatcher([source,unit])
  patrol(source);patrol(unit)
  for(let k=1;k<=300;k++)step(unit,k,()=>null)
  source.state.survey={contact:[s.x+20,s.z-6]}
  allocate(15)
  assert(unit.navigator?.order)
  step(unit,301,()=>null)
  assert.equal(s.navigation.source,source.id)
  s.battery=unit.state.ground?9:18
  step(unit,302,()=>null)
  allocate(16)
  assert.equal(s.mode,'DIVERT')
  assert(!s.navigation && !unit.navigator?.order)
  for(let k=303;k<=5000 && !s.swaps;k++) {
    step(unit,k,()=>null)
    allocate(.05*k)
  }
  assert.equal(s.swaps,1)
  assert.equal(s.mode,'AUTO')
}
console.log('PASS battery diversion takes priority over active air and ground follow-ups')
