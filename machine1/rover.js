import {world,surfaceHeight as height,waterDistance,halfExtent,routeTarget} from '../assets/terrain.js'
import {missions,roverStations,UAV_COUNT} from '../assets/fleet.js'
import {sampleWind} from '../assets/weather.js'
import {Navigator} from './navigation.js'
import {driveable,groundPath,clear,gap as distanceTo} from './ground-path.js'

const rad=Math.PI/180
const clamp=(x,lo,hi)=>Math.max(lo,Math.min(hi,x))
const wrap=a=>((a%360)+360)%360
const turn=a=>wrap(a+180)-180
const bearing=(x,z)=>Math.atan2(x,-z)/rad
const axis=v=>Number.isFinite(v)?clamp(v,-1,1):0

// A compact skid-steer rover. Its chassis follows the terrain; its camera turns independently.
export class Rover {
  constructor(id) {
    this.id=id
    this.navigator=new Navigator(id)
    this.home=world.homes[id-1]
    this.route=world.routes[id-1]
    this.station=roverStations[id-UAV_COUNT-1]
    const [x,z]=this.home
    this.state={id,ground:true,mission:missions[id-1],home:this.home,x,z,y:height(x,z),altitude:0,
      mode:'LANDED',onGround:true,landing:'station',flightSeconds:0,homeLeg:false,waypoint:0,
      speed:0,horizontalSpeed:0,verticalSpeed:0,gear:'N',brake:true,boost:false,
      yaw:wrap(id*137.508),yawRate:0,pitch:0,roll:0,
      gimbal:3,pan:0,cameraPitch:-3,cameraRoll:0,battery:100,station:null,pad:null,swaps:0,swapSeconds:0,
      windSpeed:0,windDir:0,windX:0,windY:0,windZ:0,corridor:{free:true,margin:0,floor:0,ceiling:0,transfer:null}}
    this.keys=new Set()
    this.pad=null
    this.lease=null
    this.velocity=0
    this.slip=0
    this.travel=0
    this.turnTravel=0
    this.trail=[this.home]
    this.trailLength=0
  }
  get target() { return routeTarget(this.state,this.route) }
  get path() { return this.route }
  stop() {
    this.lease=null
    this.keys.clear()
    this.pad=null
    const s=this.state
    if (s.mode==='SWAP'||s.mode==='DIVERT'||s.mode==='EMERGENCY') return
    this.navigator.reset(s)
    this.goal=s.via=null
    this.docking=false
    Object.assign(s,{mode:s.mode==='LANDED'?'LANDED':'HOVER',brake:true,boost:false,homeLeg:false,station:null})
  }
  confirmOwner(owner,lease) {
    if (this.lease==null) return
    if (!owner || lease!==this.lease) this.stop()
    else if (owner==='local') this.lastConfirmed=performance.now()
  }
  control(msg,local=false) {
    const s=this.state
    if (s.mode==='SWAP'||s.mode==='DIVERT'||s.mode==='EMERGENCY') return
    if (msg.cmd==='MANUAL_MOVE') {
      const now=performance.now()
      if (this.lease==null || msg.lease!==this.lease || msg.seq<=this.seq ||
          now-this.lastConfirmed>(local?1200:1800) || now-msg.time-this.clockOffset>500) return
      this.seq=msg.seq
      this.lastMove=now
      if (!local) this.lastConfirmed=now
      this.keys=new Set(Array.isArray(msg.keys)?msg.keys:[])
      this.pad=msg.pad||null
      return
    }
    if (msg.cmd==='CAMERA_ROTATE') {
      s.gimbal=clamp(msg.gimbal??3,-45,65)
      s.pan=clamp(msg.pan??0,-180,180)
      return
    }
    if (msg.cmd==='RELEASE_CONTROL'||msg.cmd==='HOVER') return this.stop()
    if (!['TAKE_CONTROL','AUTO_PATROL','RETURN_HOME'].includes(msg.cmd)) return
    if (s.mode==='LANDED') {
      if (msg.cmd==='RETURN_HOME') return
      s.flightSeconds=0
    }
    this.stop()
    s.landing=null
    s.pan=0
    s.gimbal=3
    if (msg.cmd==='TAKE_CONTROL') {
      s.mode='MANUAL'
      this.seq=-1
      this.lease=msg.lease
      this.lastMove=this.lastConfirmed=performance.now()
      this.clockOffset=this.lastMove-msg.time
    } else if (msg.cmd==='AUTO_PATROL') {
      s.mode='AUTO'
    } else {
      s.mode='RETURN'
      s.station=this.station.name
      s.homeLeg=true
    }
  }
  remember(p) {
    const trail=this.trail
    if(distanceTo(trail.at(-1),p)<6)return
    // Retain a traversable route home even if a direct return crosses a lake.
    const start=Math.max(0,trail.length-7)
    for(let i=start;i<trail.length-1;i++)if(clear(trail[i],p)) {
      while(trail.length>i+1)this.trailLength-=distanceTo(trail.pop(),trail.at(-1))
      break
    }
    this.trailLength+=distanceTo(trail.at(-1),p)
    trail.push(p)
  }
  steering(now) {
    const s=this.state,here=[s.x,s.z],end=this.target
    const atDock=s.homeLeg && distanceTo(here,end)<=16
    if(!this.goal || distanceTo(this.goal,end)>3 || this.blocked || atDock && !this.docking) {
      this.docking=atDock
      let path
      if(s.homeLeg && !atDock && this.blocked && s.via?.length) {
        const segment=groundPath(here,s.via[0])
        if(segment)path=[...segment,...s.via.slice(1),end]
      }
      if(atDock && !clear(here,end)) {
        // Approach the dock from its open side, clear of the charging cabinet.
        const dock=[end[0]+3,end[1]]
        const approach=groundPath(here,dock)
        if(approach)path=[...approach,end]
      }
      if(!path && s.homeLeg && this.trail.length>1 && !atDock) {
        path=this.trail.slice().reverse()
        while(path.length>1 && clear(here,path[1]))path.shift()
        if(!clear(here,path[0])) {
          const segment=groundPath(here,path[0])
          if(segment)path=[...segment,...path.slice(1)]
        }
      }
      path??=groundPath(here,end)
      this.blocked=false
      if(!path) {
        const nav=this.navigator
        if(s.navigation?.estimate && distanceTo(here,s.navigation.estimate)<20)return here
        if(nav.cell)nav.cell.blockedUntil=now*.001+120
        nav.reset(s)
        this.goal=s.via=null
        if(!s.homeLeg)s.navigation={phase:'search',target:here,label:'重新选路',visited:nav.visited,cells:nav.cells.length}
        return here
      }
      this.goal=end.slice()
      s.via=path.slice(0,-1)
    }
    while(s.via.length && distanceTo(here,s.via[0])<.58)s.via.shift()
    return s.via[0]||end
  }
  step(dt,now,weather,observe) {
    const s=this.state
    if (s.mode==='MANUAL' && now-this.lastMove>=500) this.stop()
    sampleWind(weather,s.x,s.z,2,now*.001,s)
    if (s.mode==='SWAP') {
      s.swapSeconds=Math.max(0,s.swapSeconds-dt)
      if (s.swapSeconds===0) {
        Object.assign(s,{mode:'LANDED',battery:100,station:null,swaps:s.swaps+1})
        if (this.resume) this.control({cmd:'AUTO_PATROL'})
        this.resume=false
      }
      return
    }
    if (s.mode==='LANDED'||s.mode==='EMERGENCY') return
    if(!s.homeLeg)this.remember([s.x,s.z])
    const distance=Math.max(this.trailLength,Math.hypot(s.x-this.home[0],s.z-this.home[1]))
    // Reserve the return energy before the battery is exhausted, plus a manoeuvring margin.
    if (!s.homeLeg && s.battery<=10+.02*distance) {
      this.resume=s.mode==='AUTO'
      this.stop()
      Object.assign(s,{mode:'DIVERT',homeLeg:true,station:this.station.name,pan:0,gimbal:3})
    }
    let speed=0,turnRate=0
    if(s.mode==='AUTO') this.navigator.plan(s,now,observe)
    s.boost=false
    s.brake=s.mode==='HOVER'
    if (s.mode==='MANUAL') {
      const key=(pos,neg)=>Number(this.keys.has(pos))-Number(this.keys.has(neg))
      const throttle=key('KeyW','KeyS')||axis(this.pad?.forward)
      const steering=key('KeyD','KeyA')||axis(this.pad?.right)||axis(this.pad?.turn)
      s.brake=this.keys.has('Space')||axis(this.pad?.brake)>.1
      s.boost=!!throttle && !s.brake && (this.keys.has('ShiftLeft')||this.keys.has('ShiftRight')||axis(this.pad?.boost)>.1)
      speed=s.brake?0:throttle*(s.boost?8:4.5)
      turnRate=s.brake?0:steering*82
      s.gimbal=clamp(s.gimbal+45*dt*(key('ArrowDown','ArrowUp')||axis(this.pad?.lookY)),-45,65)
      s.pan=turn(s.pan+60*dt*(key('ArrowRight','ArrowLeft')||axis(this.pad?.lookX)))
    } else if (s.mode!=='HOVER') {
      const [tx,tz]=this.steering(now), dx=tx-s.x,dz=tz-s.z
      const gap=Math.hypot(dx,dz)
      if (s.homeLeg && !s.via?.length && distanceTo(this.home,[s.x,s.z])<.26 && s.speed<.45) {
        this.trail=[this.home]
        this.trailLength=0
        this.goal=s.via=null
        const swap=s.mode==='DIVERT'||s.battery<99
        this.velocity=this.slip=0
        Object.assign(s,{mode:swap?'SWAP':'LANDED',landing:'station',homeLeg:false,
          x:tx,z:tz,y:height(tx,tz),speed:0,horizontalSpeed:0,verticalSpeed:0,yawRate:0,
          brake:true,gear:'N',swapSeconds:swap?8:0,station:swap?this.station.name:null})
        return
      }
      let delta=turn(bearing(dx,dz)-s.yaw)
      const contact=s.navigation?.estimate
      const range=contact?Math.hypot(s.x-contact[0],s.z-contact[1]):Infinity
      const reverse=range<11 && Math.abs(delta)>100
      if(reverse) delta=turn(delta+180)
      turnRate=gap<.4?0:clamp(3.3*delta,-100,100)
      speed=(reverse?-1:1)*Math.min(contact?7:4.6,(s.via?.length ? .93 : 1.25)*gap,Math.sqrt(4.2*gap))*Math.max(0,Math.cos(delta*rad))**2
      if(range<7 && !reverse && Math.abs(turn(bearing(contact[0]-s.x,contact[1]-s.z)-s.yaw))<90) {
        speed=0
        s.brake=true
      }
    }
    // Resolve wind pressure along and across the tyres. Static friction holds a
    // stopped rover. Updrafts reduce grip but the wheels stay on the terrain.
    const sin=Math.sin(s.yaw*rad),cos=Math.cos(s.yaw*rad)
    const cross=s.windX*cos+s.windZ*sin, along=s.windX*sin-s.windZ*cos
    const rolling=s.brake || !speed ? 0 : Math.min(1,Math.abs(this.velocity)/2,Math.abs(speed)/2)
    const load=rolling*s.windSpeed*(s.mode==='MANUAL'?1:.12)/clamp(1-.08*s.windY,.7,1.3)
    turnRate+=clamp(.018*cross*load,-6,6)
    speed+=clamp(.004*along*load,-1.6,1.6)
    const slide=clamp(.0035*cross*load,-1.1,1.1)
    this.slip+=clamp(slide-this.slip,-dt*4,dt*4)
    s.yawRate=turnRate
    s.yaw=wrap(s.yaw+turnRate*dt)
    const x=Math.sin(s.yaw*rad),z=-Math.cos(s.yaw*rad)
    const slope=(a,b)=>(height(s.x+.5*a,s.z+.5*b)-height(s.x-.5*a,s.z-.5*b))
    const grade=slope(x,z)
    s.pitch=Math.atan(grade)/rad
    s.roll=Math.atan(slope(-z,x))/rad
    const change=dt*(s.brake?9:speed===0?4:3)
    this.velocity+=clamp(speed/(1+Math.abs(grade))-this.velocity,-change,change)
    const nx=s.x+dt*(x*this.velocity-z*this.slip),nz=s.z+dt*(z*this.velocity+x*this.slip)
    if((s.mode==='AUTO'||s.homeLeg) && !driveable(nx,nz,1.35)) {
      this.velocity=this.slip=0
      this.blocked=true
    } else if (waterDistance(nx,nz)<1 || Math.max(Math.abs(nx),Math.abs(nz))>=halfExtent) this.velocity=this.slip=0
    else { s.x=nx;s.z=nz }
    this.travel+=dt*this.velocity
    this.turnTravel+=dt*turnRate*rad
    const y=height(s.x,s.z)
    s.verticalSpeed=dt>0?(y-s.y)/dt:0
    s.y=y
    s.speed=s.horizontalSpeed=Math.hypot(this.velocity,this.slip)
    s.gear=s.speed<.01?'N':this.velocity>0?'D':'R'
    if (s.mode==='AUTO' && s.navigation) this.navigator.aim(s,now,dt)
    s.cameraPitch=-s.gimbal
    s.flightSeconds+=dt
    s.battery=Math.max(0,s.battery-dt*(.014+.011*s.speed+.0002*Math.abs(turnRate)))
    if (!s.battery) {
      this.stop()
      this.velocity=this.slip=0
      Object.assign(s,{mode:'EMERGENCY',brake:true,gear:'N',speed:0,horizontalSpeed:0,yawRate:0})
    }
  }
}
