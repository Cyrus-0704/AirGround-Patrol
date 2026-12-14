import {base, height, waterLevel, world, routeTarget, patrolHeight, onApron} from '../assets/terrain.js'
import {sampleWind} from '../assets/weather.js'
import {corridor,lowerBound,legs,nearest,homeward} from '../assets/corridor.js'

export const rad = Math.PI / 180
const clamp = (x, min, max) => Math.min(max, Math.max(min, x))
const along = (now, target, delta) => now + clamp(target - now, -delta, delta)
const yawTo = (x, z) => Math.atan2(x, -z) / rad
const wrap = angle => ((angle % 360) + 360) % 360
const gravity = 9.81
const maxTilt = 35 * rad
const sportTilt = 43 * rad
const idleHeight = 1.1
const cruiseClearance = corridor.floor
const surface=(x,z)=>Math.max(waterLevel,height(x,z))
const climbRate=12
const launchAltitude=corridor.floor+5
const analog=(value,minimum=-1)=>Number.isFinite(value)?clamp(value,minimum,1):0

export class Drone {
  constructor(id) {
    this.id = id
    this.home = [base[0] + 13 * (id - 2), base[1]]
    const route = world.routes[id - 1]
    const [x, z] = this.home
    const [tx, tz] = route[0]
    this.state = {
      id, home:this.home, x, y: height(x, z) + 1.1, z, yaw: wrap(yawTo(tx - x, tz - z)),
      flightSeconds:0, landing:null, onGround:true, windSpeed:0, windDir:0, windX:0, windZ:0,
      speed: 0, mode: 'LANDED', altitude: 1.1, pitch: 0, roll: 0, yawRate:0, takingOff:false,
      battery: 100, gimbal: 35, pan: 0, waypoint: 0, homeLeg:false, boost: false,
      cameraPitch: -2, cameraRoll: 0, verticalSpeed: 0, horizontalSpeed: 0, thrust: 0
    }
    this.vx = this.vz = this.vy = this.turn = 0
    this.estimateX = this.estimateZ = 0
    this.keys = new Set()
    this.pad = null
    this.lease = null
    this.lastMove = 0
    this.seq = -1
    this.route=route
  }

  get route() { return this.plan }
  get target() { return routeTarget(this.state,this.route) }
  set route(next) {
    const s=this.state
    this.plan=next
    // Adjacent waypoints must have disjoint capture circles, even on short tower inspections.
    const gaps=next.map(([x,z],i)=>{
      const [u,v]=next[(i+1)%next.length]
      return Math.hypot(u-x,v-z)
    })
    this.radii=gaps.map((gap,i)=>Math.min(15,.4*(gap||Infinity),.4*(gaps.at(i-1)||Infinity)))
    this.path=legs(next,this.home)
    const near=nearest(this.path,s.x,s.z)
    // The new route may be kilometres away. Join it on an explicit, fixed access leg.
    const transfer=(s.mode==='AUTO'||s.mode==='RETURN') && near.distance>corridor.halfWidth ? [s.x,s.z] : null
    if(transfer) this.path=legs(next,this.home,transfer)
    this.back=[]
    s.waypoint=transfer || near.index<0 ? 0 : (near.index+1)%next.length
    s.corridor={transfer}
    if(s.mode==='RETURN') this.planReturn()
    this.bounds()
    this.updateTarget()
  }

  planReturn() {
    const s=this.state
    this.back=homeward(this.route,nearest(this.path,s.x,s.z).index,s.x,s.z)
    if (this.back.length) s.waypoint=this.back[0]
  }

  updateTarget() {
    const s=this.state
    if(s.mode==='LANDED') return
    this.rejoin()
    const returning=s.mode==='RETURN'
    s.homeLeg=returning && !this.back.length
    if(s.homeLeg) return
    const [x,z]=this.target
    if(Math.hypot(x-s.x,z-s.z)>this.radii[s.waypoint]) return
    if(s.waypoint===0) this.endTransfer()
    if(returning) {
      this.back.shift()
      s.homeLeg=!this.back.length
      s.waypoint=this.back[0]??0
    } else s.waypoint=(s.waypoint+1)%this.route.length
  }

  // Momentum at handover can put the aircraft on the far side of a bend.
  // Rejoin the actual leg if the next target no longer shares a capsule with us.
  rejoin() {
    const s=this.state
    const returning=s.mode==='RETURN'
    const target=returning && !this.back.length ? this.home : this.route[s.waypoint]
    const touching=this.path.filter(e=>e.a===target || e.b===target)
    if(nearest(touching,s.x,s.z).distance<=corridor.halfWidth) return
    if(returning) this.planReturn()
    else {
      const index=nearest(this.path,s.x,s.z).index
      s.waypoint=index<0 ? 0 : (index+1)%this.route.length
    }
  }

  bounds(p=nearest(this.path,this.state.x,this.state.z)) {
    const s=this.state, c=s.corridor
    c.distance=p.distance
    c.margin=Math.max(0,corridor.halfWidth-p.distance)
    c.floor=lowerBound(s.x,s.z,this.home)
    c.ceiling=corridor.ceiling
    c.free=s.mode!=='AUTO' && s.mode!=='RETURN'
    c.rejoining=!c.free && s.mode!=='LANDED' && (s.altitude<c.floor-.001 || s.altitude>c.ceiling+.001)
    c.warning=c.free||c.rejoining ? '' : c.margin<1 ? '侧向限位' : c.margin<15 ? '接近侧界' :
      s.altitude>=c.ceiling-.1 ? '高度上限' :
      c.floor===corridor.floor && s.altitude<=c.floor+.1 ? '高度下限' : ''
    return p
  }

  endTransfer() {
    const c=this.state.corridor
    if (!c.transfer) return
    c.transfer=null
    this.path=legs(this.route,this.home)
    this.bounds()
  }

  stop() {
    if(this.state.mode==='RETURN') {
      const s=this.state
      const leg=nearest(this.path,s.x,s.z).index
      s.waypoint=leg<0 ? 0 : (leg+1)%this.route.length
      this.back=[]
    }
    this.state.homeLeg=false
    this.lease = null
    this.keys.clear()
    this.pad=null
    this.state.takingOff=false
    this.state.boost = false
    this.state.mode = 'HOVER'
    this.endTransfer()
    // Only touchdown resets momentum. A mode change must not snap the airframe level.
    if (this.state.altitude <= idleHeight + .02 && this.state.speed < .35) this.land()
  }

  land() {
    this.lease=null
    this.keys.clear()
    this.pad=null
    this.endTransfer()
    this.vx = this.vz = this.vy = this.turn = 0
    this.estimateX = this.estimateZ = 0
    Object.assign(this.state, {mode:'LANDED', pitch:0, roll:0, speed:0,yawRate:0,
        landing:onApron(this.state.x,this.state.z) ? 'airport' : 'field',onGround:true,
        altitude:idleHeight,y:surface(this.state.x,this.state.z)+idleHeight,takingOff:false,
        windSpeed:0, windDir:0, windX:0, windZ:0,
        verticalSpeed:0, horizontalSpeed:0, boost:false, thrust:0, waypoint:0, homeLeg:false})
    this.bounds()
  }

  confirmOwner(owner,lease) {
    if (this.lease==null) return
    if (lease!==this.lease || !owner) this.stop()
    else if(owner==='local') this.lastConfirmed=performance.now()
  }

  control(msg, local=false) {
    const s = this.state
    if (s.mode==='LANDED' && (msg.cmd==='TAKE_CONTROL'||msg.cmd==='AUTO_PATROL')) s.flightSeconds=0
    switch (msg.cmd) {
      case 'TAKE_CONTROL':
        this.stop()
        this.lease = msg.lease
        this.seq = -1
        this.lastConfirmed = this.lastMove = performance.now()
        this.clockOffset = this.lastMove - msg.time
        s.onGround=s.mode==='LANDED'
        s.landing=null
        s.mode = 'MANUAL'
        break
      case 'MANUAL_MOVE': {
        if (this.lease == null || msg.lease !== this.lease || msg.seq <= this.seq) return
        const now=performance.now()
        if (now-this.lastConfirmed >= 1800) return
        if (Number.isFinite(this.clockOffset) && now-msg.time-this.clockOffset > 500) return
        // Local samples use the latest matching STATUS, not per-frame network echoes.
        if (local && now-this.lastConfirmed >= 1200) return
        if (!local) this.lastConfirmed = now
        this.seq = msg.seq
        if (s.mode === 'HOVER') s.mode = 'MANUAL'
        if (s.mode !== 'MANUAL') return
        this.lastMove = now
        this.keys = new Set(Array.isArray(msg.keys)?msg.keys:[])
        this.pad=msg.pad || null
        if(this.pad?.takeoff===true && s.altitude<=1.35) {
          s.takingOff=true
          s.onGround=false
        }
        break
      }
      case 'HOVER':
      case 'RELEASE_CONTROL':
        this.stop()
        break
      case 'AUTO_PATROL':
      case 'RETURN_HOME':
        if(msg.cmd==='RETURN_HOME' && s.mode==='LANDED') return
        this.stop()
        if(msg.cmd==='RETURN_HOME' && s.mode==='LANDED') return
        s.landing=null
        s.onGround=false
        s.mode = msg.cmd === 'AUTO_PATROL' ? 'AUTO' : 'RETURN'
        if(nearest(this.path,s.x,s.z).distance>corridor.halfWidth) {
          s.corridor.transfer=[s.x,s.z]
          this.path=legs(this.route,this.home,s.corridor.transfer)
          s.waypoint=0
        }
        this.bounds()
        if (s.mode==='RETURN') this.planReturn()
        // Preserve the same next point that manual guidance was showing at handover.
        this.updateTarget()
        s.pan = 0
        s.gimbal = 35
        break
      case 'CAMERA_ROTATE':
        s.gimbal = clamp(msg.gimbal ?? 35, -20, 85)
        s.pan = clamp(msg.pan ?? 0, -120, 120)
        break
    }
  }

  step(dt, now, weather) {
    const s = this.state
    if (s.mode === 'MANUAL' && now - this.lastMove >= 500) {
      const lease=this.lease
      this.stop()
      if (s.mode==='HOVER') this.lease=lease
    }
    if (s.mode==='HOVER' && now-this.lastConfirmed>=1800) this.lease=null
    if (s.mode === 'LANDED') return
    sampleWind(weather,s.x,s.z,s.altitude,now*.001,s)
    if (s.altitude>idleHeight+.15) s.flightSeconds+=dt
    // Substeps make the same flight controls stable at different rendering frame rates.
    const count = Math.max(1, Math.ceil(dt*60))
    for (let k=0;k<count && s.mode!=='LANDED';k++) this.advance(dt/count)
  }

  advance(dt) {
    const s=this.state
    let vx=0, vz=0, vy=0, turn=0, descending=false
    s.boost=false
    if (s.mode==='MANUAL' && s.takingOff) {
      const remaining=launchAltitude-s.altitude
      // Reserve stopping distance and the vertical controller's response time.
      vy=Math.min(10,Math.sqrt(7*Math.max(0,remaining)+1)-1,Math.max(-3,remaining*1.4))
      if(Math.abs(remaining)<.15 && Math.abs(this.vy)<.5) s.takingOff=false
    } else if (s.mode==='MANUAL') {
      const axis=(a,b)=>Number(this.keys.has(a))-Number(this.keys.has(b))
      const pad=this.pad
      const forward=axis('KeyW','KeyS') || analog(pad?.forward)
      const right=axis('KeyD','KeyA') || analog(pad?.right)
      turn=60*(axis('KeyE','KeyQ') || analog(pad?.turn))
      s.pan=clamp(s.pan+45*dt*(axis('ArrowRight','ArrowLeft')||analog(pad?.lookX)),-120,120)
      s.gimbal=clamp(s.gimbal+45*dt*(axis('ArrowDown','ArrowUp')||analog(pad?.lookY)),-20,85)
      const descend=this.keys.has('ControlLeft')||this.keys.has('ControlRight')||this.keys.has('KeyC')
      const brake=analog(pad?.brake,0)
      const boost=this.keys.has('ShiftLeft')||this.keys.has('ShiftRight') ? 1 : analog(pad?.boost,0)
      s.boost=Boolean((forward||right) && boost && !brake)
      const speed=22*(brake ? 1-brake : 1+boost)/Math.max(1,Math.hypot(forward,right))
      const yaw=s.yaw*rad
      vy=12*((Number(this.keys.has('Space'))-Number(descend)) || analog(pad?.lift))
      descending=vy<0
      if(vy>0) s.onGround=false
      if (!s.onGround) {
        vx=(forward*Math.sin(yaw)+right*Math.cos(yaw))*speed
        vz=(-forward*Math.cos(yaw)+right*Math.sin(yaw))*speed
      }
    } else if (s.mode==='AUTO'||s.mode==='RETURN') {
      const home=s.homeLeg
      const [tx,tz]=this.target
      const dx=tx-s.x,dz=tz-s.z,distance=Math.hypot(dx,dz)
      const landing=home && distance<.75 && s.horizontalSpeed<1
      if(landing && s.altitude<1.18 && Math.abs(this.vy)<.6) {
        s.x=tx
        s.z=tz
        s.y=height(tx,tz)+idleHeight
        s.altitude=idleHeight
        this.land()
        this.bounds()
        return
      }
      const heading=wrap(yawTo(dx,dz)-s.yaw+180)-180
      turn=distance<3 ? 0 : clamp(heading*2,-65,65)
      // Slow before tight turns and flare on final approach.
      const speed=landing||s.altitude<cruiseClearance||s.altitude>corridor.ceiling?0:Math.min(23,Math.sqrt(6*distance),distance*.95)
      vx=speed*dx/Math.max(.01,distance)
      vz=speed*dz/Math.max(.01,distance)
      const above=landing?s.altitude-idleHeight:0
      const descent=Math.min(10, Math.sqrt(7*Math.max(0,above)),above*1.15+.12)
      vy=landing ? -descent : clamp((patrolHeight(this.id)-s.altitude)*1.4,-10,12)
    }
    this.turn=along(this.turn,turn,190*dt)
    s.yawRate=this.turn
    s.yaw=wrap(s.yaw+dt*this.turn)
    this.integrate(vx,vz,vy,dt)
    if(descending && s.altitude<=idleHeight+.02) {
      this.land()
      return
    }
    // Track the actual flight path in manual, coasting hover, patrol and return alike.
    this.updateTarget()
  }

  integrate(targetX,targetZ,targetY,dt) {
    const s=this.state
    const lane=this.bounds(), c=s.corridor
    // Free flight and a subsequent hover ignore the corridor, never the terrain.
    // Rejoining from above or below must not teleport the aircraft vertically.
    const floorAt=(x,z)=>c.free ? idleHeight :
      s.altitude<c.floor ? s.altitude : lowerBound(x,z,this.home)
    const ceiling=c.free ? Infinity : Math.max(s.altitude,c.ceiling)
    if(!c.free) {
      const outward=targetX*lane.nx+targetZ*lane.nz
      const excess=Math.max(0,outward-Math.sqrt(8*Math.max(0,c.margin-1)))
      targetX-=excess*lane.nx
      targetZ-=excess*lane.nz
    }
    targetY=clamp(targetY,-Math.sqrt(7*Math.max(0,s.altitude-floorAt(s.x,s.z))),
      Math.sqrt(7*Math.max(0,ceiling-s.altitude)))
    // Anticipate terrain-following limits before reaching a steep slope.
    if(Math.hypot(targetX,targetZ)>1) {
      const look=1.45, x=s.x+targetX*look,z=s.z+targetZ*look
      const y=surface(x,z)
      const rise=y+floorAt(x,z)-s.y
      const fall=s.y-y-ceiling
      const scale=Math.min(1,climbRate*look/Math.max(1,rise,fall))
      targetX*=scale
      targetZ*=scale
      targetY=clamp(clamp(targetY,rise/look,-fall/look),-climbRate,climbRate)
    }
    const sin=Math.sin(s.yaw*rad),cos=Math.cos(s.yaw*rad)
    const verticalAccel=clamp((targetY-this.vy)*3.5,-4.3,6)
    const up=gravity+verticalAccel
    // Drag is relative to the air. The controller compensates for steady wind
    // with a lag, leaving visible drift and bank changes when a gust arrives.
    const airX=this.vx-s.windX, airZ=this.vz-s.windZ
    const drag=.014+.0015*Math.hypot(airX,airZ)
    const responseWind=1-Math.exp(-dt/.85)
    this.estimateX+=(s.windX-this.estimateX)*responseWind
    this.estimateZ+=(s.windZ-this.estimateZ)*responseWind
    const ax=(targetX-this.vx)*1.45+drag*(this.vx-this.estimateX)
    const az=(targetZ-this.vz)*1.45+drag*(this.vz-this.estimateZ)
    const limit=up*Math.tan(s.boost?sportTilt:maxTilt)
    const scale=limit/Math.max(limit,Math.hypot(ax,az))
    const forward=(ax*sin-az*cos)*scale
    const right=(ax*cos+az*sin)*scale
    const pitch=-Math.atan2(forward,up)/rad
    const roll=-Math.atan2(right,Math.hypot(up,forward))/rad
    // The same attitude is used by the renderer, the instrument and the thrust calculation.
    const response=1-Math.exp(-dt/.175)
    s.pitch=along(s.pitch,pitch,Math.min(122*dt,Math.abs(pitch-s.pitch)*response))
    s.roll=along(s.roll,roll,Math.min(143*dt,Math.abs(roll-s.roll)*response))
    const f=-up*Math.tan(s.pitch*rad)
    const r=-up*Math.tan(s.roll*rad)/Math.cos(s.pitch*rad)
    this.vx+=(sin*f+cos*r-drag*airX)*dt
    this.vz+=(-cos*f+sin*r-drag*airZ)*dt
    this.vy+=verticalAccel*dt
    const fromX=s.x,fromZ=s.z,fromY=s.y
    s.x+=this.vx*dt
    s.z+=this.vz*dt
    // A gust or residual momentum can still reach the wall. Project the position and
    // discard only the outward component of ground velocity.
    const p=nearest(this.path,s.x,s.z)
    if (!c.free && p.distance>corridor.halfWidth) {
      s.x=p.x+corridor.halfWidth*p.nx
      s.z=p.z+corridor.halfWidth*p.nz
      const escape=Math.max(0,this.vx*p.nx+this.vz*p.nz)
      this.vx-=p.nx*escape
      this.vz-=p.nz*escape
    }
    // Find the longest feasible movement this step. Never teleport vertically
    // when the hillside rises/falls faster than the aircraft can climb/descend.
    const feasible=(x,z)=>{
      const g=surface(x,z)
      return g+floorAt(x,z)<=fromY+climbRate*dt && g+ceiling>=fromY-climbRate*dt
    }
    if (!feasible(s.x,s.z)) {
      const dx=s.x-fromX,dz=s.z-fromZ
      let a=0,b=1
      for(let i=0;i<12;i++) {
        const t=(a+b)*.5
        if(feasible(fromX+t*dx,fromZ+t*dz)) a=t
        else b=t
      }
      s.x=fromX+a*dx
      s.z=fromZ+a*dz
      this.vx*=a
      this.vz*=a
    }
    const ground=surface(s.x,s.z), floor=floorAt(s.x,s.z)
    s.altitude=clamp(s.y+this.vy*dt-ground,floor,ceiling)
    s.y=ground+s.altitude
    if(dt>0) this.vy=clamp((s.y-fromY)/dt,-climbRate,climbRate)
    this.bounds()
    s.horizontalSpeed=Math.hypot(this.vx,this.vz)
    s.verticalSpeed=this.vy
    s.speed=Math.hypot(s.horizontalSpeed,this.vy)
    s.thrust=Math.hypot(f,r,up)/gravity
    s.battery=Math.max(0,s.battery-dt*(.008*s.thrust+.00028*s.speed))
    const depression=Math.min(s.gimbal,Math.max(2,(s.altitude-1)*1.45))
    const stabilizer=1-Math.exp(-dt/.11)
    s.cameraPitch+=(-depression+.13*s.pitch-s.cameraPitch)*stabilizer
    s.cameraRoll+=(.1*s.roll-s.cameraRoll)*stabilizer
    if(s.mode==='HOVER' && s.altitude<=idleHeight+.02 && s.speed<.35) this.land()
  }
}
