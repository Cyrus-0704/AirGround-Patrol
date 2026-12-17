import assert from 'node:assert/strict'
import {Drone} from '../machine1/drone.js'
import {guidance,viewHeading} from '../machine1/instruments.js'
import {routes,routeTarget,patrolHeight,height,waterLevel} from '../assets/terrain.js'
import {weatherState} from '../assets/weather.js'

const close=(a,b)=>assert(Math.abs(a-b)<1e-6,`${a} != ${b}`)
const pose={yaw:359,pan:32}
close(viewHeading(pose,'chase',.49),(.49*180/Math.PI+359)%360)
close(viewHeading(pose,'orbit',Math.PI/2),89)
close(viewHeading(pose,'first',Math.PI/2),31)

for(const [mission,plans] of Object.entries(routes)) for(const [i,route] of plans.entries()){
  const id=i+1
  for(const wind of [weatherState('clear',0),weatherState('gust',18,90)]) {
    const d=new Drone(id),s=d.state
    d.route=route
    d.control({cmd:'AUTO_PATROL'})
    const order=[s.waypoint]
    let t=0
    while(order.length<=route.length && t<800000){
      const previous=s.waypoint
      d.step(.05,t+=50,wind)
      if(s.waypoint!==previous) {
        const [x,z]=route[previous]
        assert(Math.hypot(s.x-x,s.z-z)<16.5)
        order.push(s.waypoint)
      }
    }
    assert.deepEqual(order,[...route.keys(),0],mission+' '+id+' waypoint sequence')
    d.control({cmd:'RETURN_HOME'})
    let approached=false
    for(let n=0;n<10000 && s.mode!=='LANDED';n++) {
      if(s.homeLeg){approached=true;assert.equal(d.target,d.home)}
      else assert.equal(d.target,route[d.back[0]])
      d.step(.05,t+=50,wind)
    }
    assert(approached && s.mode==='LANDED' && !s.homeLeg)
  }
  const d=new Drone(id),s=d.state
  d.route=route
  d.control({cmd:'TAKE_CONTROL',lease:9})
  // Cross the first waypoint under actual stick input, without the automatic pilot.
  s.yaw=Math.atan2(route[0][0]-s.x,s.z-route[0][1])*180/Math.PI
  // Each aircraft now starts at its own station. Allow the full leg at 22 m/s
  // plus five seconds for takeoff and acceleration.
  const crossingTime=Math.hypot(route[0][0]-s.x,route[0][1]-s.z)/22+5
  for(let k=1;k*.05<=crossingTime && s.waypoint===0;k++){
    d.control({cmd:'MANUAL_MOVE',lease:9,seq:k,keys:k<75?['Space','KeyW']:['KeyW']})
    d.lastMove=50*k
    d.step(.05,d.lastMove)
  }
  assert.equal(s.waypoint,1,mission+' '+id+' manual crossing')
  d.control({cmd:'AUTO_PATROL'})
  assert.equal(s.waypoint,1,mission+' '+id+' resume')
  assert.equal(d.target,route[1])
  d.control({cmd:'TAKE_CONTROL',lease:10})
  for(let j=1;j<route.length;j++){
    const [x,z]=route[j]
    s.x=x;s.z=z;s.altitude=patrolHeight(id);s.y=Math.max(height(x,z),waterLevel)+s.altitude
    d.vx=d.vz=d.vy=0
    d.step(1/60,d.lastMove)
    assert.equal(s.waypoint,(j+1)%route.length)
    assert.equal(routeTarget(s,route),d.target)
  }
  const a=Math.PI/180
  s.x=route[0][0]+62*Math.sin(a);s.z=route[0][1]+62*Math.cos(a)
  const g=guidance(d,1)
  close(g.distance,62);close(g.direction,359);close(g.relative,-2)
  close(guidance(d,357).relative,2)
  s.x=route[0][0];s.z=route[0][1]
  assert.equal(guidance(d,50).direction,null)
  console.log('PASS',mission,id,route.length,'points, two automatic loops, manual guidance, handover, return')
}
