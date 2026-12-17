import assert from 'node:assert/strict'
import {base,height,surfaceHeight,gridYard,roadX,waterDistance} from '../assets/terrain.js'
import {stations,depot,homeFor} from '../assets/stations.js'
import {UAV_COUNT,roverStations} from '../assets/fleet.js'

const overlap=([x,z,w,d],[u,v,a,b])=>Math.abs(x-u)<(w+a)/2 && Math.abs(z-v)<(d+b)/2
const [px,pz,pw,pd]=depot.parking
const houses=depot.lodges.map(([x,z])=>[x,z,2*5.71*1.35,2*4.285*1.32])
const trucks=depot.pickups.map(([x,z])=>[x,z,2.55,4.94])
for(const [x,z,w,d] of trucks) {
  assert(Math.abs(x-px)+w/2<pw/2 && Math.abs(z-pz)+d/2<pd/2)
}
assert(!overlap(...trucks))
const margin=2*(Math.hypot(1.55,1.29)+1.04)
const apron=[0,0,...stations[0].size]
const airfields=[apron,depot.parking,...houses,[...depot.helipad,21,21],[-28,-21,10,10]]
for(const [i,area] of airfields.entries())for(const other of airfields.slice(i+1))
  assert(!overlap(area,other),'compound collision '+area+' / '+other)
const equipment=[[23.5,-3.14,1.46,5.5],
  [...depot.windsock,7.3,7.3],...depot.lights.map(p=>[...p,2.35,.8]),
  [-15,-14,16.2,.16],[11.5,-14,21.2,.16],[-.5,14,45.2,.16],[-24,-9,.16,8.2],[-24,9,.16,8.2]]
const aircraft=[]
let capacity=0
for(const site of stations) {
  const [w,d]=site.size
  const cabinets=[-1,1].map(side=>[side*(site===stations[0]?21:w/2-1.6),0,1.82,4.24])
  const fixtures=site===stations[0]?[...equipment,...trucks,...houses,...cabinets]:cabinets
  assert.deepEqual(site.pads.filter(p=>!p.id).map(p=>p.code),['V1','V2'])
  const spaces=site.pads.map(({point:[x,z],id})=>{
    if(id){
      aircraft.push(id)
      assert.deepEqual([x,z],homeFor(id))
    }
    const u=x-site.x,v=z-site.z
    assert(Math.abs(u)+margin/2<w/2 && Math.abs(v)+margin/2<d/2)
    for(const dx of [-margin/2,margin/2])for(const dz of [-margin/2,margin/2]) {
      assert(waterDistance(x+dx,z+dz)>0)
      assert(Math.abs(surfaceHeight(x+dx,z+dz)-height(site.x,site.z))<.001)
    }
    return [u,v,margin,margin]
  })
  capacity+=spaces.length
  for(const [i,p] of spaces.entries())for(const area of [...spaces.slice(i+1),...fixtures])
    assert(!overlap(p,area),'rotor collision '+site.name+' '+p+' / '+area)
}
assert.deepEqual(aircraft.sort((a,b)=>a-b),Array.from({length:UAV_COUNT},(_,i)=>i+1))
assert.equal(capacity,UAV_COUNT+2*stations.length)
for(const {x,z} of roverStations)assert(waterDistance(x,z)>4)
for(let dx=-25.5;dx<=25.5;dx++)for(let dz=-18;dz<=18;dz++)
  assert(Math.abs(surfaceHeight(gridYard[0]+dx,gridYard[1]+dz)-height(...gridYard))<.001)
let clearance=Infinity
for(let dz=-30;dz<=35;dz+=.125) {
  const x=roadX(base[1]+dz)-base[0]
  const d=Math.hypot(Math.max(0,Math.abs(x)-24),Math.max(0,Math.abs(dz)-14))-3.64
  clearance=Math.min(clearance,d)
}
assert(clearance>1)
console.log('PASS',capacity,'aircraft pads, 5 garages, heliport, depot, substation, road edge',clearance.toFixed(2),'m')
