import assert from 'node:assert/strict'
import {scatter,walker} from '../machine1/movement.js'
import {waterDistance} from '../assets/terrain.js'
import {stations} from '../assets/stations.js'
import {roverStations} from '../assets/fleet.js'

let seed=7721
const random=()=>((seed=Math.imul(seed,1664525)+1013904223)>>>0)/4294967296
for(let n=0;n<20;n++){
  const points=scatter(47,random), quadrants=new Set()
  for (const [i,[x,z]] of points.entries()) {
    assert(waterDistance(x,z)>44)
    quadrants.add(2*(x>0)+(z>0))
    for(const b of [...stations,...roverStations]) assert(Math.hypot(x-b.x,z-b.z)>=500)
    for(const [u,v] of points.slice(0,i))assert(Math.hypot(x-u,z-v)>=400)
  }
  assert.equal(quadrants.size,4)
  if(n)continue
  const actors=points.map(p=>walker(p,2.4,random)),states=actors.map(a=>a.p)
  for(let i=0;i<600;i++)for(const a of actors)a.step(.1,states,[])
  for(const p of states)assert(p.distance>30 && waterDistance(p.x,p.z)>=9)
}
console.log('PASS 20 deployments, 47 independent walkers, no actors placed at stations')
