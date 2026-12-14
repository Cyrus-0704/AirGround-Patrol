import assert from 'node:assert/strict'
import { Drone } from '../machine1/drone.js'
import { height, routes, halfExtent } from '../assets/terrain.js'

const rounded = n => Math.round(n * 100)/100
for (const fps of [20, 30, 60, 144]) {
  const craft = new Drone(2)
  let t=0, seq=0
  const s=craft.state
  // Keep this acceleration/braking test on a straight, northbound leg.
  // The mission routes and lateral stops are exercised separately.
  craft.route=[[s.x,s.z-1300],[s.x+700,s.z-1300],[s.x+700,s.z]]
  s.y+=100
  s.altitude+=100
  s.yaw=0
  craft.control({cmd:'TAKE_CONTROL',lease:71})
  function simulate(keys,seconds) {
    for(let i=0;i<Math.round(seconds*fps);i++) {
      t+=1000/fps
      craft.control({cmd:'MANUAL_MOVE',keys,seq:++seq,lease:71})
      craft.lastMove=t
      craft.step(1/fps,t)
    }
    assert.ok(Math.abs(s.pitch)<44 && Math.abs(s.roll)<44)
    assert.ok(Math.abs(s.altitude-(s.y-height(s.x,s.z)))<1e-6)
    return Object.fromEntries(['y','speed','horizontalSpeed','pitch','roll','cameraPitch','verticalSpeed'].map(k=>[k,rounded(s[k])]))
  }
  const climb=simulate(['Space'],.8)
  // Upward velocity must first be arrested, then the aircraft loses altitude.
  const reverse=simulate(['ControlLeft'],.3)
  const descend=simulate(['ControlLeft'],2.4)
  assert.ok(reverse.verticalSpeed>0 && reverse.verticalSpeed<climb.verticalSpeed)
  assert.ok(climb.verticalSpeed>0 && descend.verticalSpeed<0 && descend.y<climb.y)
  const rest=simulate([],3)
  assert.equal(rest.horizontalSpeed,0)
  const alone=simulate(['ShiftRight'],1)
  assert.equal(alone.y,rest.y)
  const forward=simulate(['KeyW'],.65)
  const cruise=simulate(['KeyW'],5)
  const launch=simulate(['KeyW','ShiftLeft'],.65)
  const boost=simulate(['KeyW','ShiftRight'],5)
  const brake=simulate([],.9)
  const hover=simulate([],8)
  const right=simulate(['KeyD'],.7)
  const counter=simulate([],1)
  assert.ok(forward.pitch < -22 && launch.pitch < -30)
  assert.ok(Math.abs(cruise.horizontalSpeed-22)<1 && boost.horizontalSpeed>42)
  assert.ok(brake.pitch>18 && brake.horizontalSpeed<boost.horizontalSpeed)
  assert.ok(Math.abs(hover.pitch)<1 && hover.horizontalSpeed<.1)
  assert.ok(right.roll < -20 && counter.roll>0)
  craft.control({cmd:'MANUAL_MOVE',keys:['ShiftLeft'],seq,lease:71})
  assert.equal(craft.keys.size,0)
  craft.step(.02,t+501)
  assert.equal(s.mode,'HOVER')
  assert.equal(s.boost,false)
  console.log(JSON.stringify({fps,forward,cruise,launch,boost,brake,hover,right}))
}
for (const [name,route] of Object.entries(routes)) {
  for (let id=1;id<=3;id++) {
    const d=new Drone(id)
    d.route=route[id-1]
    d.control({cmd:'AUTO_PATROL'})
    const passed=new Set()
    let t=0
    for (;t<12000;t++) {
      d.step(.05,t*50)
      const s=d.state
      assert.ok(Math.abs(s.x)<=halfExtent && Math.abs(s.z)<=halfExtent)
      assert.ok(Number.isFinite(s.y) && Number.isFinite(s.yaw))
      passed.add(s.waypoint)
      if(passed.size===d.route.length && s.waypoint===0) break
    }
    assert.equal(passed.size,d.route.length,name+' route '+id)
    d.control({cmd:'RETURN_HOME'})
    for(let i=0;i<6500 && d.state.mode!=='LANDED';i++)d.step(.05,(t+i+1)*50)
    assert.equal(d.state.mode,'LANDED',name+' return '+id)
    assert.ok(Math.hypot(d.state.x-d.home[0],d.state.z-d.home[1])<.01)
    console.log(name,id,'waypoints',passed.size,'return',d.state.mode)
  }
}
