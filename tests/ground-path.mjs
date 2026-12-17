import assert from 'node:assert/strict'
import {clear,driveable,gradeAt,groundPath,mapTrees} from '../machine1/ground-path.js'
import {riverX,surfaceHeight} from '../assets/terrain.js'
import {Rover} from '../machine1/rover.js'
import {roverStations} from '../assets/fleet.js'
import {weatherState} from '../assets/weather.js'

// A trunk lies on a direct approach to the charger. Check every edge of
// the detour, including the last connection from the grid to the exact goal.
const {x,z}=roverStations[0]
const start=[x+12,z-17],goal=[x+12,z+17]
assert(clear(start,goal))
const stem=[x+12,surfaceHeight(x+12,z),z,17]
const center={x:Math.floor(stem[0]/300)*300+150,z:Math.floor(z/300)*300+150}
mapTrees([{mesh:{geometry:{boundingSphere:{center},attributes:{tree:{array:stem}}}}}])
assert(!clear(start,goal))
const path=groundPath(start,goal)
assert(path.length>=2)
for(const [i,p] of path.entries())assert(clear(path[i-1]||start,p))
assert.deepEqual(path.at(-1),goal)
assert.equal(groundPath(start,[stem[0],stem[2]]),null)
assert.equal(groundPath(start,[riverX(0)+160,0]),null)
assert(!driveable(riverX(0),0))
console.log('PASS station obstacle, whole-edge path check and river separation')

let seed=724
Math.random=()=>((seed=Math.imul(seed,1664525)+1013904223)>>>0)/4294967296
const w=weatherState('rain')
for(let id=27;id<=31;id++) {
  const d=new Rover(id),s=d.state
  d.control({cmd:'AUTO_PATROL'})
  let t=0
  function step(){
    d.step(.1,t+=100,w,()=>null)
    assert(gradeAt(s.x,s.z)<=.48 && driveable(s.x,s.z,1.35))
    assert(Math.max(Math.abs(s.pitch),Math.abs(s.roll))<27)
  }
  while(t<250000)step()
  assert(d.navigator.visited>4)
  d.control({cmd:'RETURN_HOME'})
  while(t<780000 && s.mode!=='LANDED')step()
  assert.deepEqual([s.mode,s.x,s.z],['LANDED',...d.home])
  console.log('PASS',id,'autonomous patrol and dock return after',d.navigator.visited,'cells')
}
