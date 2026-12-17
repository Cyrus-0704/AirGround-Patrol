// Uniformly spaced synthetic observation targets, never exposed to the planner.
// Tests optical visibility and motion, not the neural recognition accuracy.
import {height,waterDistance,rescueZone,towers} from '../assets/terrain.js'
import {weatherState} from '../assets/weather.js'
import {ids,UAV_COUNT} from '../assets/fleet.js'
import {Drone} from '../machine1/drone.js'
import {Rover} from '../machine1/rover.js'
import {sight} from '../machine1/sensors.js'
import {airTraffic} from '../machine1/traffic.js'
import {swapPlanner} from '../machine1/patrol.js'
import assert from 'node:assert/strict'
let seed=724
Math.random=()=>((seed=Math.imul(seed,1664525)+1013904223)>>>0)/4294967296
const fleet=ids.map(i=>i<=UAV_COUNT?new Drone(i):new Rover(i))
const d=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1])
const paths=[]
for(const craft of fleet) {
 craft.control({cmd:'AUTO_PATROL'})
 if(craft.id%2===0 || craft.state.ground || craft.searchArea)continue
 const r=craft.route
 let len=0,maxTurn=0,minLeg=Infinity
 for(let i=0;i<r.length;i++){
  const a=r[(i+r.length-1)%r.length],b=r[i],c=r[(i+1)%r.length]
  len+=d(a,b);minLeg=Math.min(minLeg,d(a,b))
  const turn=Math.acos(((b[0]-a[0])*(c[0]-b[0])+(b[1]-a[1])*(c[1]-b[1]))/d(a,b)/d(b,c))*180/Math.PI
  maxTurn=Math.max(maxTurn,turn)
 }
 paths.push([craft.id,Math.round(len),Math.round(d(craft.home,r[0])),Math.round(d(fleet[craft.id].home,fleet[craft.id].route[0])),Math.round(maxTurn),Math.round(minLeg)])
}
const {west,east,north,south}=rescueZone
const sites=[]
for(let x=west+50;x<east;x+=100)for(let z=north+50;z<south;z+=100)
 if(waterDistance(x,z)>5) sites.push({x,z,y:height(x,z)+.9,seen:0})
const pylons=towers.map(([x,z])=>({x,z,y:height(x,z)+22,seen:0,stable:0,best:0}))
const swarm=fleet.slice(0,UAV_COUNT),ground=fleet.slice(UAV_COUNT),service=swapPlanner(swarm)
const traffic=airTraffic(fleet)
const w=weatherState('rain')
const elapsed=[]
let closest=Infinity,when,under=0,minPair=Infinity,allturn=0,fastturn=0
const last=ground.map(()=>({steep:0,far:0,stall:0,max:0,progress:0,water:1000,maxTilt:0}))
const duration=1200
for(let k=1;k<=duration*10;k++){
 const t=k*.1
 traffic(t)
 service(t)
 for(const u of fleet)u.step(.1,k*100,w,()=>null)
 for(const d of swarm){
  const s=d.state
  if(Math.abs(s.yawRate)>40 && s.altitude>45) {
    allturn++
    if(s.speed>11)fastturn++
  }
  if(k%5===0 && s.mode==='AUTO' && s.altitude>=44) {
    if(s.mission==='rescue')for(const p of sites)if(!p.seen && Math.abs(s.x-p.x)<305 && Math.abs(s.z-p.z)<305 && sight(s,p,305))p.seen=t
    if(s.mission==='power')for(const p of pylons)if(sight(s,p,260)){
      p.seen++
      const u=sight(s,p,170)
      if(u && u.quality>.51)p.stable++
    }
  }
  for(let j=d.id;j<UAV_COUNT;j++){
    const b=swarm[j].state
    if(Math.abs(s.x-b.x)>65||Math.abs(s.z-b.z)>65||s.altitude<8||b.altitude<8)continue
    const r=Math.hypot(s.x-b.x,s.y-b.y,s.z-b.z)
    if(r<closest){closest=r;when=[s.id,b.id,t,Math.round(s.x),Math.round(s.z)]}
    if(r<6)under++
    if(s.id%2 && s.id+1===b.id && !d.searchArea)minPair=Math.min(r,minPair)
  }
 }
 for(const [i,c] of ground.entries()){
  const s=c.state,o=last[i]
  o.water=Math.min(o.water,waterDistance(s.x,s.z))
  o.progress=s.navigation?.visited??o.progress
  o.far=Math.max(o.far,d([s.x,s.z],c.home))
  o.maxTilt=Math.max(Math.abs(s.pitch),Math.abs(s.roll),o.maxTilt)
  if(Math.max(Math.abs(s.pitch),Math.abs(s.roll))>27)o.steep++
  if(s.speed<.1)o.stall++;else o.stall=0
  o.max=Math.max(o.max,o.stall)
 }
 if(k%1800===0)elapsed.push([k/10,sites.filter(p=>p.seen>0).length,sites.length,pylons.filter(p=>p.seen>0).length,pylons.filter(p=>p.stable>0).length])
}
const out={duration,paths,closest,when,under,minPair,allturn,fastturn,elapsed,last,pylons:pylons.map(p=>p.stable)}
console.log(JSON.stringify(out,(_,v)=>typeof v==='number'?+v.toFixed(2):v))
assert(under===0 && closest>6)
assert.equal(sites.filter(p=>p.seen).length,sites.length)
assert(pylons.every(p=>p.stable>0))
assert(last.every(p=>p.steep===0 && p.progress>=10 && p.max<200))
console.log('PASS 20 min storm, terrain sightlines, route spacing and ground limits')
