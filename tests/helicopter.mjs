import assert from 'node:assert/strict'
import {Scene} from '../assets/three.module.js'
import {weatherState} from '../assets/weather.js'
import {height,base,forestSite,roadX} from '../assets/terrain.js'
import {stations} from '../assets/stations.js'
import {createHelicopter} from '../machine1/helicopter.js'

const scene=new Scene()
const {state:s,root,dispatch,update}=createHelicopter(scene)
const start=[s.x,s.y,s.z]
assert(Math.hypot(s.x-base[0],s.z-base[1])>24)
for(let z=s.z-16;z<=s.z+16;z+=.25)
  assert(Math.hypot(s.x-roadX(z),s.z-z)>9+6)
for(const {point:[x,z]} of stations[0].pads){
  assert(Math.hypot(x-s.x,z-s.z)>9+3.25)
}
assert.equal(s.phase,'standby')
assert.equal(s.water,s.capacity)
const task=(epoch,target=forestSite)=>({type:'CONTROL',cmd:'FIRE_RESPONSE',task_id:'heli-'+epoch,run_id:'a',
  fire_epoch:epoch,target})
assert(!dispatch(task(1,[NaN,24])))
assert(!dispatch(task(1,[3,3500])))
assert(!dispatch({...task(1),cmd:'CAPTURE'}))
let clock=0,minHit=s.capacity,maxHit=0
function mission(epoch,point,weather,fps,kind='hit') {
  const request=task(epoch,point)
  assert(dispatch(request))
  assert(!dispatch(request))
  const seen=new Set()
  let elapsed=0,hits=0,droppedAt=0,firstHit=0,high=0
  const fire={x:point[0]+(kind==='miss'?42:1.5),z:point[1]-1.5,epoch,active:true,
    hit(litres) {
      if(!firstHit)firstHit=elapsed
      hits+=litres
      assert.equal(s.phase,'drop')
      assert(hits<=s.capacity-s.water)
    }}
  while(s.phase!=='standby'&&elapsed<130) {
    elapsed+=1/fps
    clock+=1/fps
    if(kind==='clear'&&elapsed>11)fire.active=false
    if(kind==='replaced'&&elapsed>23)fire.epoch=epoch+1
    update(1/fps,clock,weather,fire)
    if(s.phase==='drop'&&!droppedAt)droppedAt=elapsed
    seen.add(s.phase)
    assert(Number.isInteger(s.water)&&s.water>=0&&s.water<=s.capacity)
    assert.deepEqual(root.position.toArray(),[s.x,s.y,s.z])
    const clearance=s.y-height(s.x,s.z)
    high=Math.max(high,clearance)
    assert(clearance>=2)
    if(s.phase==='outbound' || s.phase==='drop')assert(clearance>=29)
    if(s.phase==='drop'){
      assert(Math.abs(root.rotation.x)<.02 && Math.abs(root.rotation.z)<.02)
      assert(Math.hypot(s.x-point[0],s.z-point[1])<=8)
    }
  }
  assert.deepEqual([s.x,s.y,s.z],start)
  assert.equal(s.phase,'standby')
  assert(!dispatch({...request,task_id:request.task_id+'-2'}))
  assert.equal(s.water,s.capacity)
  assert.equal(s.target,null)
  assert(high<70)
  if(kind==='hit'){
    assert.deepEqual([...seen],['takeoff','outbound','hover','drop','return','landing','refill','standby'])
    assert(firstHit-droppedAt>1.5)
    assert(hits>=.6*s.capacity,`epoch ${epoch}, ${hits} L`)
    minHit=Math.min(minHit,hits)
    maxHit=Math.max(maxHit,hits)
  } else {
    assert.equal(hits,0)
    if(kind==='clear')assert(!seen.has('drop'))
  }
}
let epoch=0
for(const fps of [20,60,144])for(const dir of [0,90,180,270]){
  const a=++epoch*2.4
  mission(epoch,[378+92*Math.cos(a),334+92*Math.sin(a)],weatherState('rain',18,dir),fps)
}
console.log('PASS 12 squall flights, all at 18 m/s, landed water range',minHit,maxHit)
mission(++epoch,forestSite,weatherState('clear',0),60)
mission(++epoch,forestSite,weatherState('rain'),20,'clear')
mission(++epoch,forestSite,weatherState('rain'),60,'miss')
mission(++epoch,forestSite,weatherState('rain'),60,'replaced')
console.log('PASS actual ground impact required, stale incident, off-target, abort, return and refill')

// A newer confirmed event during a flight waits for the tank to refill.
const first=task(++epoch), second=task(++epoch,[345,381])
const fire={active:true,x:378,z:334,epoch:first.fire_epoch,hit(litres) {
  this.used=(this.used||0)+litres
  if(this.used>=1200)this.active=false
}}
assert(dispatch(first))
let queued=false,processed=false
const weather=weatherState('rain')
for(let n=0;n<3200 && s.phase!=='standby';n++){
  update(.05,clock+=.05,weather,fire)
  if(s.phase==='return' && !queued){
    assert(!fire.active)
    Object.assign(fire,{x:345,z:381,active:true,epoch:second.fire_epoch,used:0})
    assert(dispatch(second))
    assert(!dispatch(second))
    queued=true
  }
  if(s.task_id===second.task_id && s.phase==='takeoff') {
    processed=true
    assert.equal(s.water,s.capacity)
  }
}
assert(queued && processed && !fire.active)
assert.equal(s.phase,'standby')
console.log('PASS one pending dispatch, servicing and re-launch')
