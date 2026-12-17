import assert from 'node:assert/strict'
import {assertPaired} from './paired.js'
import {Drone} from '../machine1/drone.js'
import {insideRescue,patrolHeight,rescueZone,routes,world} from '../assets/terrain.js'
import {UAV_COUNT,rescueIds,missions} from '../assets/fleet.js'
import {weatherState} from '../assets/weather.js'
import {corridor} from '../assets/corridor.js'

const all=Array.from({length:UAV_COUNT},(_,i)=>new Drone(i+1))
assert.equal(all.length,26)
const fixed=all.filter(d=>!rescueIds.includes(d.id))
assert.equal(fixed.length,20)
for(const [mission,plans] of Object.entries(routes))for(const path of plans){
  const match=fixed.filter(d=>d.state.mission===mission && JSON.stringify(d.route)===JSON.stringify(path))
  assert.equal(match.length,1)
  assertPaired(path,world.routes[match[0].id])
}
for(let i=0;i<fixed.length;i+=2) {
  const a=fixed[i], b=fixed[i+1]
  assertPaired(a.route,b.route)
  if(a.state.mission==='power') {
    assert(Math.abs(a.route[0][1]-b.route[0][1])>=1500)
    for(let k=0;k<a.route.length;k++) {
      const [x,z]=a.route[k], [px,pz]=a.route.at(k-1), [nx,nz]=a.route[(k+1)%a.route.length]
      const u=Math.hypot(x-px,z-pz),v=Math.hypot(nx-x,nz-z)
      assert(u>=24)
      assert(((x-px)*(nx-x)+(z-pz)*(nz-z))/(u*v)>-.5)
    }
  }
  assert.equal(missions[a.id-1],missions[b.id-1])
  assert(Math.abs(patrolHeight(a.id)-patrolHeight(b.id))>=9)
}
const zones=rescueIds.map(id=>world.sectors[id-1][0])
assert.equal(zones.reduce((a,z)=>a+4*z.rx*z.rz,0),(rescueZone.east-rescueZone.west)*(rescueZone.south-rescueZone.north))
for(let i=0;i<zones.length;i++){
  const a=zones[i]
  for(const b of zones.slice(i+1))assert(Math.abs(a.x-b.x)>=a.rx+b.rx || Math.abs(a.z-b.z)>=a.rz+b.rz)
}
let seed=106
Math.random=()=>((seed=Math.imul(seed,1664525)+1013904223)>>>0)/4294967296
const storm=weatherState('rain')
for(const d of all) {
  const s=d.state, dynamic=rescueIds.includes(d.id)
  const seen=new Set()
  let inside=false,count=0,clearance=Infinity,margin=Infinity
  const approach=Math.hypot(d.target[0]-s.x,d.target[1]-s.z)
  d.control({cmd:'AUTO_PATROL'})
  for(let i=1;i<=30000;i++) {
    const before=s.waypoint,mode=s.mode
    d.step(.1,i*100,storm,()=>null)
    for(const key of ['x','z','y','battery','altitude'])assert(Number.isFinite(s[key]))
    assert(s.battery>0 && s.mode!=='EMERGENCY',d.id+' battery')
    if(s.mode!=='AUTO'){inside=false;continue}
    const c=s.corridor
    assert(c.distance<=corridor.halfWidth+.001,d.id+' outside')
    assert(s.altitude<=c.ceiling+.001 && s.altitude>=c.floor-.001,d.id+' height')
    if(c.floor===corridor.floor)clearance=Math.min(clearance,s.altitude)
    margin=Math.min(margin,c.margin)
    if(dynamic){
      assert(insideRescue(...d.target))
      if(inside && !insideRescue(s.x,s.z))throw Error(d.id+' left rescue sector')
      if(insideRescue(s.x,s.z,20))inside=true
      if(s.navigation?.phase==='scan')seen.add(d.target.join())
      if(!s.reentry && seen.size>=d.navigator.cells.length && d.navigator.visited>=d.navigator.cells.length)break
    } else if(mode==='AUTO' && before!==s.waypoint) {
      assert.equal(before,count,'skipped waypoint '+d.id)
      count++
      if(count===d.route.length)break
    }
  }
  if(dynamic)assert.equal(d.navigator.visited,d.navigator.cells.length,'coverage '+d.id)
  else assert.equal(count,d.route.length,'route '+d.id)
  console.log(d.id,missions[d.id-1],dynamic?'cells':'points',dynamic?d.navigator.visited:count,'entry',Math.round(approach),'minAGL',clearance.toFixed(1),'margin',margin.toFixed(1),'swaps',s.swaps)
}
console.log('PASS paired patrol circuits, non-overlapping search sectors and automatic corridor limits in thunderstorm')
