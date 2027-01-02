import {nearestStation} from '../assets/stations.js'
import {patrolHeight} from '../assets/terrain.js'

// Station releases and short-term separation advice for the simulated fleet.
// A manual pilot keeps control. The automatic participant yields instead.
export function airTraffic(fleet) {
  const air=fleet.filter(d=>!d.state.ground)
  const departures=new Map()
  let next=0
  return time=>{
    for(const d of air) {
      const s=d.state
      if(s.mode!=='AUTO' || !d.departure || s.altitude>1.2)continue
      if(d.queuedFrom===d.departure)continue
      const site=nearestStation(s.x,s.z)
      // Do not launch through a neighbouring approach. Grant the next slot
      // only on actual takeoff so a hold cannot release queued aircraft together.
      const inbound=air.some(b=>{
        const q=b.state
        if(!q.homeLeg || (q.mode!=='DIVERT' && q.mode!=='RETURN'))return false
        const [x,z]=b.target
        return Math.hypot(x-site.x,z-site.z)<26 && Math.hypot(x-q.x,z-q.z)<240
      })
      s.waitLanding=inbound
      s.launchWait=Math.max(inbound?1:0,(departures.get(site)??0)-time)
      s.onGround=!!s.launchWait
      if(!s.launchWait) {
        d.queuedFrom=d.departure
        departures.set(site,time+4)
      }
    }
    if(time<next)return
    next=time+.1
    for(const d of air) {
      d.avoidX=d.avoidZ=0
      if(time>=d.clearAt)d.separation=0
    }
    for(const [i,a] of air.entries())for(let j=i+1;j<air.length;j++) {
      const b=air[j],p=a.state,q=b.state
      if(p.altitude<8 || q.altitude<8)continue
      const x=q.x-p.x,z=q.z-p.z
      if(Math.abs(x)>210 || Math.abs(z)>210)continue
      const vx=b.vx-a.vx,vz=b.vz-a.vz
      const t=Math.max(0,Math.min(4,-(x*vx+z*vz)/(vx*vx+vz*vz||1)))
      if((x+vx*t)**2+(z+vz*t)**2>23**2)continue
      const dy=q.y-p.y,end=dy+t*(b.vy-a.vy)
      if(dy*end>0 && Math.min(Math.abs(dy),Math.abs(end))>27)continue
      // Do not invert cruise layers when one craft is crossing a hillside.
      const up=patrolHeight(a.id)>patrolHeight(b.id)?1:-1
      const closing=Math.hypot(vx,vz)
      const nx=closing>.5?vz/closing:0,nz=closing>.5?-vx/closing:0
      const offset=x*nx+z*nz
      // Bias both paths to opposite sides of their relative track. The
      // autopilot still enforces the corridor and acceleration limits.
      const drift=t>0 ? Math.sign(offset||1)*Math.min(8,(23-Math.abs(offset))*.85/Math.max(.65,t)) : 0
      for(const d of [a,b]) {
        const s=d.state
        if(!['AUTO','RETURN','DIVERT'].includes(s.mode) || s.altitude<43 ||
           s.homeLeg && Math.hypot(s.x-d.target[0],s.z-d.target[1])<36)continue
        d.avoidX+=nx*(d===a?-drift:drift)
        d.avoidZ+=nz*(d===a?-drift:drift)
        d.separation=d===a?up:-up
        d.clearAt=time+3.2
      }
    }
  }
}
