import {halfExtent, height, waterDistance, villages, roadX, towerX} from '../assets/terrain.js'
import {stations} from '../assets/stations.js'
import {roverStations} from '../assets/fleet.js'

const tau=2*Math.PI
const clamp=(v,lo,hi)=>Math.max(lo,Math.min(v,hi))
const bases=[...stations,...roverStations]
function walkable(x,z) {
  if(Math.max(Math.abs(x),Math.abs(z))>halfExtent-35 || waterDistance(x,z)<9)return false
  if(villages.some(v=>Math.hypot(v.x-x,v.z-z)<v.r+5))return false
  return Math.hypot(height(x+3,z)-height(x-3,z),height(x,z+3)-height(x,z-3))<3.8
}

// Rejection sampling over the full valley. Neither the patrol routes nor
// the target coordinates are used to choose the other side's initial heading.
export function scatter(count,random=Math.random) {
  const points=[]
  for(let n=0;n<25000 && points.length<count;n++){
    const x=(2*random()-1)*(halfExtent-110),z=(2*random()-1)*(halfExtent-110)
    if(!walkable(x,z) || waterDistance(x,z)<45 || Math.abs(roadX(z)-x)<14 ||
       Math.abs(x-towerX(z))<25 || bases.some(b=>Math.hypot(b.x-x,b.z-z)<500) ||
       points.some(([u,v])=>Math.hypot(x-u,z-v)<400))continue
    // Prefer natural glades without cutting holes in the terrain at spawn.
    if(Math.sin(x/76)*Math.cos(z/92)+.44*Math.sin(x/41+z/30)>-.22)continue
    points.push([x,z])
  }
  if(points.length!==count)throw Error('没有足够的分散陆地落点')
  return points
}

export function walker([x,z],speed,random=Math.random) {
  const p={x,z,yaw:random()*tau,speed:0,distance:0}
  let tx=x,tz=z,remaining=0,rest=0,pace=0,weave=random()*tau
  function step(dt,others,vehicles) {
    if ((remaining-=dt)<=0 || Math.hypot(tx-p.x,tz-p.z)<2) {
      // A new heading is relative to the current location, never the spawn.
      for(let i=0;i<18;i++){
        const angle=p.yaw+(random()-.5)*(i<6?3.6:tau),r=24+random()*102
        const u=p.x+r*Math.sin(angle),v=p.z+r*Math.cos(angle)
        if(!walkable(u,v) || !walkable((u+p.x)*.5,(v+p.z)*.5))continue
        tx=u;tz=v
        break
      }
      pace=speed*(.48+.83*random())
      remaining=6+random()*17
      rest=random()<.22?.7+2.4*random():0
    }
    rest-=dt
    weave+=dt*.57
    const direction=Math.atan2(tx-p.x,tz-p.z)+.24*Math.sin(weave)+.09*Math.sin(weave*2.67)
    let dx=Math.sin(direction),dz=Math.cos(direction),urgent=false
    function avoid(q,range) {
      if(q===p || Math.abs(p.x-q.x)>range || Math.abs(p.z-q.z)>range)return
      const x=p.x-q.x,z=p.z-q.z,d=Math.hypot(x,z)
      if(d>=range) return
      const push=(range-d)*3/(range*Math.max(.05,d))
      dx+=push*x
      dz+=push*z
      urgent=true
    }
    for(const q of others) avoid(q,5)
    for(const {state:s} of vehicles) if(s.ground) avoid(s,6)
    for(const b of bases) avoid(b,55)
    const error=Math.atan2(dx,dz)-p.yaw
    const turn=Math.atan2(Math.sin(error),Math.cos(error))
    p.yaw+=clamp(turn,-dt*2.35,dt*2.35)
    const target=(urgent?speed*1.23:rest>0?0:pace)*Math.max(.06,Math.cos(turn))
    p.speed+=clamp(target-p.speed,-dt*4,dt*2.1)
    const nx=p.x+p.speed*dt*Math.sin(p.yaw),nz=p.z+p.speed*dt*Math.cos(p.yaw)
    if(!walkable(nx,nz)){
      // Turn back from a bank or cliff instead of snapping to a valid cell.
      p.speed=0
      tx=p.x-16*Math.sin(p.yaw);tz=p.z-16*Math.cos(p.yaw)
      remaining=4
      return
    }
    p.distance+=Math.hypot(nx-p.x,nz-p.z)
    p.x=nx;p.z=nz
  }
  return {p,step}
}
