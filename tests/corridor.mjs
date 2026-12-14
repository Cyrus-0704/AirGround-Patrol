import assert from 'node:assert/strict'
import {Drone} from '../machine1/drone.js'
import {corridor,lowerBound,legs,nearest,homeward} from '../assets/corridor.js'
import {routes,height,waterLevel,base} from '../assets/terrain.js'
import {weatherState} from '../assets/weather.js'

const tolerance=1e-6
let steps=0,maxDistance=0,maxHeight=0
// Independent distance calculation on every step, including capsule ends.
function distance(a,b,x,z) {
  const dx=b[0]-a[0],dz=b[1]-a[1]
  const dot=(x-a[0])*dx+(z-a[1])*dz
  if(dot<=0) return Math.hypot(x-a[0],z-a[1])
  if(dot>=dx**2+dz**2) return Math.hypot(x-b[0],z-b[1])
  return Math.abs((x-a[0])*dz-(z-a[1])*dx)/Math.hypot(dx,dz)
}
function check(d) {
  const {x,y,z,corridor:c,altitude}=d.state
  const raw=d.route
  const values=raw.map((p,i)=>distance(p,raw[(i+1)%raw.length],x,z))
  values.push(distance(d.home,raw[0],x,z))
  if(c.transfer) values.push(distance(c.transfer,raw[0],x,z))
  const r=Math.min(...values)
  assert(r<=corridor.halfWidth+tolerance && Math.abs(c.distance-r)<tolerance)
  assert(Math.abs(c.margin+r-corridor.halfWidth)<tolerance)
  assert(altitude<=corridor.ceiling+tolerance && altitude>=lowerBound(x,z,d.home)-tolerance)
  assert(Math.abs(altitude-(y-Math.max(waterLevel,height(x,z))))<tolerance)
  maxDistance=Math.max(maxDistance,r)
  maxHeight=Math.max(maxHeight,altitude)
  steps++
}

function drive(d,fps,wind){
  let elapsed=0,seq=0
  return (duration,keys=[])=>{
    const s=d.state
    for(let i=0;i<Math.round(fps*duration);i++){
      const {x,y,z}=s
      elapsed+=1000/fps
      if(s.mode==='MANUAL') {
        d.control({cmd:'MANUAL_MOVE',keys,lease:51,seq:++seq})
        d.lastMove=elapsed
      }
      d.step(1/fps,elapsed,wind)
      assert(Math.hypot(x-s.x,z-s.z)<56/fps+.17,'horizontal discontinuity')
      assert(Math.abs(s.y-y)*fps<=12.01,'vertical discontinuity')
      check(d)
      if(s.mode==='LANDED') return
    }
  }
}
const square=[[0,0],[0,-1000],[1000,-1000],[1000,0]]
assert.deepEqual(homeward(square,2,1000,-130),[3,0])
assert.deepEqual(homeward(square,1,200,-1000),[1,0])
assert.equal(nearest(legs(square,[0,500]),-90,-600).distance,90)
for(const fps of [20,60,144]) {
  const d=new Drone(2), s=d.state
  const [x,z]=base
  d.route=[[x,z-1500],[x+1200,z-1500],[x+1200,z+500]]
  s.yaw=0
  const step=drive(d,fps,weatherState('clear',0))
  d.control({cmd:'TAKE_CONTROL',lease:51})
  step(17,['Space'])
  assert.equal(s.altitude,corridor.ceiling)
  step(19,['KeyW'])
  step(5)
  step(14,['ShiftLeft','KeyA'])
  assert(s.corridor.margin<2 && s.x<x-88)
  const here=s.z
  step(5,['KeyW','KeyA','ShiftLeft'])
  assert(s.z<here-42,'cannot slide along the boundary')
  step(15,['ControlLeft'])
  assert.equal(s.altitude,corridor.floor)
  step(3,['KeyD'])
  assert(s.corridor.margin>5,'cannot fly back inward')
  step(17,['KeyD','ShiftLeft'])
  assert(s.corridor.margin<2 && s.x>x+88)
  d.control({cmd:'RETURN_HOME'})
  step(150)
  assert.equal(s.mode,'LANDED')
}
console.log('PASS left and right walls, tangential motion, top, bottom, return at 20/60/144 Hz')

for(const [name,missions] of Object.entries(routes))for(let id=1;id<=3;id++){
  const d=new Drone(id)
  d.route=missions[id-1]
  const s=d.state,step=drive(d,20,weatherState('gust',18,id*90))
  d.control({cmd:'AUTO_PATROL'})
  step(125)
  d.control({cmd:'TAKE_CONTROL',lease:51})
  step(7,['KeyA','ShiftLeft','Space'])
  step(5,['KeyS','ShiftLeft','KeyE'])
  d.control({cmd:'HOVER'})
  step(4)
  const [x,y,z]=[s.x,s.y,s.z]
  d.route=routes[name==='forest'?'power':'forest'][id-1]
  assert.deepEqual([s.x,s.y,s.z],[x,y,z])
  d.control({cmd:'AUTO_PATROL'})
  step(235)
  assert.equal(s.corridor.transfer,null,'ingress did not close')
  d.control({cmd:'RETURN_HOME'})
  step(550)
  assert.equal(s.mode,'LANDED',name+' '+id)
  assert(Math.hypot(s.x-d.home[0],s.z-d.home[1])<.01)
}
console.log('PASS all 9 mission paths with gusts, manual takeover, task switch, rejoin and return')
assert(Math.abs(height(930,698.999999)-height(930,699.000001))<.001)
for (const fps of [20,60,120]) {
  const d=new Drone(2)
  d.control({cmd:'AUTO_PATROL'})
  for(let i=0;i<fps*220;i++) {
    const y=d.state.y
    d.step(1/fps,i*1000/fps)
    const vertical=(d.state.y-y)*fps
    assert(Math.abs(vertical)<=12+tolerance)
    if(fps>=60) assert(Math.abs(vertical-d.state.verticalSpeed)<tolerance)
    check(d)
  }
}
for(const wind of [weatherState('clear',0),weatherState('gust',18,45)]) {
  const d=new Drone(3),step=drive(d,20,wind)
  d.control({cmd:'AUTO_PATROL'})
  step(100)
  d.control({cmd:'TAKE_CONTROL',lease:51})
  step(9,['KeyW','KeyD','ShiftLeft'])
  d.control({cmd:'RELEASE_CONTROL'})
  d.control({cmd:'RETURN_HOME'})
  step(14)
  const here=[d.state.x,d.state.z]
  step(20)
  assert(Math.hypot(d.state.x-here[0],d.state.z-here[1])>200,'stuck at bend after takeover')
  step(410)
  assert.equal(d.state.mode,'LANDED')
}
console.log('PASS lake seam, steep terrain speed and handover near bends')
console.log({steps,maxDistance,maxHeight})
