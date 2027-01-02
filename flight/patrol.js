import {height,insideRescue,towers} from '../assets/terrain.js'
import {missions} from '../assets/fleet.js'
import {Navigator,passable} from './navigation.js'

const rad=Math.PI/180
const wrap=a=>((a+180)%360+360)%360-180
const clamp=(a,v)=>Math.max(-v,Math.min(v,a))
const gap=(s,p)=>Math.hypot(s.x-p[0],s.z-p[1])

// A scout keeps moving along its corridor. Only the gimbal slews to the cue.
// No device can read an actor's position through this interface.
export function survey(s,observe,t,dt,flash) {
  const patrol=s.survey??={label:'',contact:null}
  const mobile=s.mission==='wildlife'||s.mission==='rescue'
  if(!patrol.next || t>=patrol.next) {
    patrol.next=t+.18
    const m=s.altitude>=40 && observe?.(s,t)
    patrol.contact=m?.quality>0?[m.x,m.z]:null
    patrol.label=patrol.contact?'上报线索':flash?'雷击排查':s.id%2?'正向巡航':'反向巡航'
  }
  // The towers are mapped infrastructure. Point at the next inspection span
  // without requiring any knowledge of whether a fault exists.
  let look=patrol.contact || flash
  if(!look && s.mission==='power') {
    const x=s.x+37*Math.sin(s.yaw*rad),z=s.z-37*Math.cos(s.yaw*rad)
    let best=175**2
    for(const tower of towers) {
      const dist=(tower[0]-x)**2+(tower[1]-z)**2
      if(dist<best){best=dist;look=tower}
    }
  }
  const zoom=mobile && patrol.contact
  const angle=look?Math.atan2(look[0]-s.x,s.z-look[1])/rad-s.yaw:Math.sin(t*.81+s.id)*52
  const targetHeight=s.mission==='forest'?14:s.mission==='power'?20:1
  const gimbal=look?Math.atan2(s.y-height(...look)-targetHeight,gap(s,look))/rad:mobile?42:35
  s.pan=wrap(s.pan+clamp(wrap(angle-s.pan),125*dt))
  s.gimbal+=clamp(Math.max(-20,Math.min(88,gimbal))-s.gimbal,82*dt)
  s.cameraFov=(s.cameraFov||53)+clamp((zoom?10:mobile?58:53)-(s.cameraFov||53),65*dt)
  s.cameraPitch=-s.gimbal
  s.cameraRoll=0
}

const onPatrol=d=>d.state.mode==='AUTO' && !d.state.launchWait && !d.state.reentry && !d.navigator?.order
function canLeave(fleet,d,follow=false) {
  if(d.state.ground)return true
  // An order may take 155 s. Leave enough range for it and one service cycle.
  const hasTime=p=>p.state.battery>=p.batteryPlan().reserve+30
  if(follow && !hasTime(d))return false
  if(d.searchArea) {
    const team=fleet.filter(p=>p.searchArea)
    return team.filter(onPatrol).length>Math.floor(team.length*2/3)
  }
  const mate=fleet.find(p=>p.id===(d.id%2?d.id+1:d.id-1))
  return !mate || onPatrol(mate) && (!follow || hasTime(mate))
}

// Give overlapping battery deadlines room to spread out. The craft's own
// reserve check remains independent and always takes precedence.
export function swapPlanner(fleet) {
  const aircraft=fleet.filter(d=>!d.state.ground)
  // Each simulation owns its occupancy view. A commitment updates the
  // aircraft state synchronously, before the next battery decision.
  const states=aircraft.map(d=>d.state)
  for(const d of aircraft)d.aircraft=states
  const servicing=s=>s.mode==='DIVERT'||s.mode==='SWAP'||s.reentry
  let next=0
  return time=>{
    if(time<next)return
    next=time+1
    if(aircraft.filter(d=>servicing(d.state)).length>=6)return
    const queue=[]
    for(const d of aircraft) {
      if(d.state.mode!=='AUTO' || d.state.reentry || d.state.battery>72)continue
      const plan=d.batteryPlan()
      if(plan.station)queue.push({d,plan,slack:(d.state.battery-plan.reserve)/.09})
    }
    // The six search aircraft share two relief slots. Start their rotation earlier.
    const urgency=job=>job.slack-(job.d.searchArea?85:0)
    queue.sort((a,b)=>urgency(a)-urgency(b))
    // Allow for the rest of the pair to complete a round trip before the reserve.
    if(!queue.some((job,i)=>urgency(job)<=112+17*i))return
    for(const {d,plan,slack} of queue) {
      if(slack>560)continue
      if(!onPatrol(d) || !canLeave(aircraft,d))continue
      if(slack>155 && aircraft.some(p=>p.state.station===plan.station.name))continue
      d.checkBattery(plan)
      next=time+12
      break
    }
  }
}

// One follow-up at a time per lead. Repeated reports refresh observations
// but never reset the mission deadline or pull a second scout off its route.
export function dispatcher(fleet) {
  let next=0
  const jobs=[]
  return t=>{
    if(t<next)return
    next=t+.25
    for(let i=jobs.length-1;i>=0;i--) {
      const job=jobs[i], unit=job.unit
      if(unit.state.mode!=='AUTO' || unit.navigator!==job.nav)job.done=true
      if(!job.done && (t>=job.deadline || job.nav.finished || !job.nav.order)) {
        if(unit.state.ground)job.nav.reset(unit.state)
        else unit.resumeCircuit()
        job.done=true
      }
      if(job.done && t>=job.cooldown)jobs.splice(i,1)
    }
    for(const source of fleet) {
      const s=source.state
      if(s.mode!=='AUTO' || s.reentry || s.navigation?.source)continue
      const point=s.survey?.contact || s.navigation?.contact
      if(!point || !point.every(Number.isFinite))continue
      const active=jobs.find(j=>j.mission===s.mission && Math.hypot(j.point[0]-point[0],j.point[1]-point[1])<110)
      if(active) {
        if(!active.done) {
          active.point=point.slice()
          if(!active.nav.track)active.nav.order.point=active.point
        }
        continue
      }
      if(jobs.some(j=>!j.done && j.source===source))continue
      let best=Infinity,unit=null
      for(const d of fleet) {
        const candidate=d.state
        if(s===candidate || candidate.mode!=='AUTO'||candidate.launchWait || candidate.reentry || candidate.battery<30 ||
           missions[d.id-1]!==s.mission || candidate.navigation?.contact || d.navigator?.order ||
           jobs.some(j=>!j.done && (j.source===d || j.unit===d || j.unit===source)))continue
        if(!canLeave(fleet,d,true) || d.searchArea && !insideRescue(...point))continue
        const dist=gap(candidate,point)
        if(candidate.ground && (dist>530 || !passable(candidate,point)))continue
        // Preserve an airborne patrol when a nearby camera on the ground can verify.
        const cost=dist/(candidate.ground?5:21)+(candidate.ground?0:16)
        if(cost<best){unit=d;best=cost}
      }
      if(!unit)continue
      const duration=Math.min(155,Math.max(30,best+24))
      const nav=unit.navigator??new Navigator(unit.id)
      nav.assign(point,source.id,t,duration)
      unit.navigator=nav
      unit.state.survey=null
      jobs.push({unit,nav,source,point:point.slice(),mission:s.mission,deadline:t+duration,cooldown:t+duration+45})
    }
  }
}
