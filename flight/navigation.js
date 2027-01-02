import {world,height,halfExtent,waterDistance,rescueZone,insideRescue,patrolHeight} from '../assets/terrain.js'
import {missions,rescueIds,isGround} from '../assets/fleet.js'
import {driveable} from './ground-path.js'

const rad=Math.PI/180
// Horizontal footprint of the narrowest search pass, reserving about 10% overlap.
const searchFov=56, searchPitch=55
const searchSpacing=2*Math.min(...rescueIds.map(patrolHeight))*Math.tan(searchFov*rad/2)*16/9/
  Math.sin(searchPitch*rad)*.9
const wrap=a=>((a+180)%360+360)%360-180
const clamp=(x,max)=>Math.max(-max,Math.min(max,x))
const distance=(s,[x,z])=>Math.hypot(s.x-x,s.z-z)
const direction=(s,[x,z])=>Math.atan2(x-s.x,s.z-z)/rad
const names={search:'区域搜索',scan:'转向扫描',track:'跟踪观察',predict:'短时预测',reacquire:'附近重搜'}

// Ground vehicles have no bridge model. Screen the whole proposed leg,
// including the final jittered destination, before committing to a crossing.
export function passable(s,[x,z]) {
  const n=Math.ceil(Math.hypot(s.x-x,s.z-z)/8)
  for(let i=1;i<=n;i++) if(waterDistance(s.x+(x-s.x)*i/n,s.z+(z-s.z)*i/n)<3)return false
  return true
}

// The planner knows its search bounds and its own state. Only the sensor callback
// can provide a sighting. No simulated actor or incident is imported here.
export class Navigator {
  constructor(id) {
    this.ground=isGround(id)
    this.rescue=rescueIds.includes(id)
    this.mobile=['wildlife','rescue'].includes(missions[id-1])
    this.areas=world.sectors[id-1]
    this.cells=[]
    // Each cell has a last visit time, but no predecessor or successor.
    for(const {x,z,r,rx=r,rz=r} of this.areas) {
      const step=this.ground?110:this.rescue?searchSpacing:this.mobile?270:108
      const dx=this.rescue?2*rx/Math.ceil(2*rx/step):step
      const dz=this.rescue?2*rz/Math.ceil(2*rz/step):step
      for(let a=-rx+dx*.5;a<rx-.001;a+=dx) for(let b=-rz+dz*.5;b<rz-.001;b+=dz) {
        if(r && Math.hypot(a,b)>r*.95)continue
        const u=x+a,v=z+b
        if(Math.max(Math.abs(u),Math.abs(v))>halfExtent-45 || this.ground && waterDistance(u,v)<18)continue
        this.cells.push({point:[u,v],level:height(u,v),visited:null})
      }
    }
    this.visited=0
  }
  reset(s) {
    this.track=this.cell=this.pause=this.recovery=null
    this.next=0
    this.finished=false
    this.order=this.flash=null
    if(s.navigation) {
      s.navigation=null
      s.cameraFov=0
      s.pan=0
      s.gimbal=this.ground?3:35
    }
  }
  assign(point,source,t,limit) {
    this.finished=false
    this.order={point:[...point],source,until:t+limit}
    this.track=this.cell=this.pause=this.recovery=this.ignore=null
    this.next=0
  }
  alert(x,z,t) {
    // A visible flash is a bearing to investigate, not a fire observation.
    this.flash={point:[x+Math.random()*30-15,z+Math.random()*30-15],until:t+21}
    this.ignore=this.track=this.recovery=this.cell=this.pause=null
  }
  choose(s,t) {
    // Travel cost favours nearby unexplored ground. Jitter breaks ties and
    // varies the actual observation position even after full coverage.
    let best=Infinity
    this.cell=null
    const jitter=this.ground?3:this.mobile?8:20
    for(const cell of this.cells) {
      if(cell.blockedUntil>t)continue
      const age=cell.visited==null?0:4000+1500*Math.exp(-(t-cell.visited)/90)
      const gap=distance(s,cell.point)
      const heading=direction(s,cell.point)*rad
      // Penalise abrupt reversals, steep climbs and exposure to headwinds.
      // Choose again after every observation instead of fixing a lawnmower path.
      const headwind=Math.max(0,-s.windX*Math.sin(heading)+s.windZ*Math.cos(heading))
      const extra=this.rescue?42*(1-Math.cos(heading-s.yaw*rad))+
        .23*Math.max(0,cell.level-(s.y-s.altitude))+.005*headwind*gap:0
      const cost=gap+age+extra+Math.random()*(this.ground?18:this.rescue?18:65)
      if(cost>=best)continue
      const point=cell.point.map(x=>x+jitter*(2*Math.random()-1))
      if(this.ground && !driveable(...point))continue
      best=cost
      this.cell=cell
      this.target=point
    }
    if(!this.cell) this.target=[s.x,s.z]
    this.pause=null
    this.replanAt=t+55
  }
  search(s,t) {
    if(this.order) {
      const [x,z]=this.order.point
      const a=Math.atan2(s.z-z,s.x-x),r=this.ground?9:45
      if(distance(s,[x,z])<r+8) this.order.until=Math.min(this.order.until,t+8)
      this.target=[x+r*Math.cos(a),z+r*Math.sin(a)]
      return 'assist'
    }
    if(this.flash && t<this.flash.until) {
      const [x,z]=this.flash.point
      this.target=[x+(s.id===1?-86:86),z+45]
      return 'search'
    }
    this.flash=null
    if(this.ground && !this.departed) {
      this.leaveAt??=t+4.5
      if(t<this.leaveAt) {
        this.target=[s.x,s.z]
        return 'scan'
      }
      this.departed=true
    }
    if(this.ground && this.cell && t>this.replanAt) this.cell=null
    if(!this.cell) this.choose(s,t)
    if(!this.cell)return 'scan'
    if(!this.pause && distance(s,this.target)<(this.ground?1.4:9)) {
      if(this.cell.visited==null) this.visited++
      this.cell.visited=t
      this.pause={until:t+(this.ground?4.5:3.2)}
    }
    if(this.pause && t>=this.pause.until) this.choose(s,t)
    return this.pause?'scan':'search'
  }
  measure(s,observation,t) {
    if(!observation || !(observation.quality>0))return
    const {x,z}=observation
    if(!Number.isFinite(x)||!Number.isFinite(z))return
    if(this.rescue && !insideRescue(x,z))return
    if(this.ignore && t<this.ignore.until && Math.hypot(x-this.ignore.x,z-this.ignore.z)<45)return
    const p=this.track
    if(this.order && !p && Math.hypot(x-this.order.point[0],z-this.order.point[1])>90)return
    if(!p || t-p.time>2) {
      this.track={x,z,vx:0,vz:0,time:t,began:t,angle:Math.atan2(s.z-z,s.x-x),view:0}
      this.flash=null
      if(this.order)this.order.until=Math.max(this.order.until,t+22)
      this.recovery=this.cell=this.pause=null
      return
    }
    // Alpha-beta tracking rejects jumps to a different object and smooths sensor jitter.
    const dt=Math.max(.05,t-p.time)
    const dx=x-p.x-p.vx*dt,dz=z-p.z-p.vz*dt
    if(Math.hypot(dx,dz)>(this.mobile?6+dt*12:35))return
    const gain=.3+.32*Math.min(1,observation.quality)
    p.x+=p.vx*dt+gain*dx
    p.z+=p.vz*dt+gain*dz
    if(this.mobile){
      p.vx=clamp(p.vx+.085*dx/dt,10)
      p.vz=clamp(p.vz+.085*dz/dt,10)
    }
    p.time=t
  }
  follow(s,t) {
    const p=this.track,dt=t-p.time
    const lead=Math.min(2,dt+.6)
    const x=p.x+p.vx*lead,z=p.z+p.vz*lead
    const range=this.ground?11:this.mobile?43:s.mission==='power'?55:96
    const angle=this.mobile?Math.atan2(s.z-p.z,s.x-p.x):p.angle
    this.target=[x+range*Math.cos(angle),z+range*Math.sin(angle)]
    if(dt>2) {
      this.recovery={point:[x,z],until:t+(this.ground?10:7)}
      this.track=null
      return 'reacquire'
    }
    if(dt>.25) return 'predict'
    if(!this.mobile && distance(s,this.target)<13) {
      p.until??=t+6
      if(t>=p.until) {
        if(++p.view===3) {
          // End a stationary inspection after three views and revisit later.
          this.ignore={x:p.x,z:p.z,until:t+35}
          this.track=null
          return this.search(s,t)
        }
        p.angle+=(p.view===1?.86:-1.66)*(s.id%2?1:-1)
        p.until=null
      }
    }
    return 'track'
  }
  plan(s,now,observe) {
    const t=now*.001
    if(s.navigation && t<this.next)return false
    this.next=t+.1
    if(!s.cameraFov) s.cameraFov=this.ground?48:38
    if(this.ground || s.altitude>=40)this.measure(s,observe?.(s,t),t)
    if(this.recovery && t>=this.recovery.until)this.recovery=null
    if(this.track && t-this.track.began>24) {
      this.ignore={x:this.track.x,z:this.track.z,until:t+70}
      this.track=this.recovery=this.order=null
      this.finished=true
    }
    if(this.order && t>this.order.until) {
      this.track=this.recovery=this.order=null
      this.finished=true
    }
    const phase=this.track?this.follow(s,t):this.recovery?'reacquire':this.search(s,t)
    if(this.recovery) {
      // Look past the last bearing from a nearby stand-off, then widen the search.
      const [x,z]=this.recovery.point, a=Math.atan2(s.z-z,s.x-x),r=this.ground?10:40
      this.target=[x+r*Math.cos(a),z+r*Math.sin(a)]
    }
    const p=this.track
    const estimate=p?[p.x+p.vx*(t-p.time),p.z+p.vz*(t-p.time)]:this.recovery?.point??null
    if(this.rescue) {
      const {west,east,north,south}=rescueZone
      const inset=38
      this.target=[Math.max(west+inset,Math.min(east-inset,this.target[0])),
                   Math.max(north+inset,Math.min(south-inset,this.target[1]))]
    }
    s.navigation={phase,source:this.order?.source,label:phase==='assist'?'接令复核':this.flash?'雷击排查':phase==='track'&&!this.mobile?'多角度观察':names[phase],
      target:this.target,contact:phase==='track'?estimate:null,estimate,visited:this.visited,cells:this.cells.length}
    return true
  }
  aim(s,now,dt) {
    const {phase,estimate,target}=s.navigation
    const t=now*.001,locked=phase==='track'
    const tracking=locked || phase==='predict'
    const range=estimate?distance(s,estimate):0
    let heading,gimbal
    if(tracking) {
      const h=s.mission==='forest'?21:s.mission==='power'?23:.85
      heading=direction(s,estimate)
      gimbal=Math.atan2(s.y+(this.ground?1.18:-.36)-height(...estimate)-h,range)/rad
    } else if(this.order) {
      const aim=this.order.point
      heading=direction(s,aim)+24*Math.sin(t*1.9)
      gimbal=Math.atan2(s.y+(this.ground?1.18:-.36)-height(...aim)-(s.mission==='forest'?15:1),distance(s,aim))/rad
    } else if(this.flash) {
      heading=direction(s,this.flash.point)+19*Math.sin(t*1.75)
      gimbal=Math.atan2(s.y-height(...this.flash.point)-12,distance(s,this.flash.point))/rad
    } else {
      const scan=phase==='scan'||phase==='reacquire'
      heading=scan ? t*86 : direction(s,target)+(this.ground?64:38)*Math.sin(t*1.45)
      gimbal=this.ground?3:scan?62+15*Math.sin(t*2):this.mobile?searchPitch:38
    }
    // A finite gimbal rate lets the same camera lose a fast contact and recover it.
    const error=wrap(heading-s.yaw-s.pan)
    const zoom=locked && Math.abs(error)<10 && Math.abs(s.gimbal-gimbal)<8
    const fov=this.ground?(zoom?35:48):this.mobile?(zoom?12:searchFov):53
    s.cameraFov+=clamp(fov-s.cameraFov,55*dt)
    s.pan=wrap(s.pan+clamp(error,dt*135))
    s.gimbal+=clamp(Math.max(-35,Math.min(89,gimbal))-s.gimbal,dt*90)
    s.cameraPitch=-s.gimbal
    s.cameraRoll=0
  }
}
