import {height, waterLevel, slideSite, towers} from '../assets/terrain.js'

// Simulated line-of-sight measurements for steering only. No species,
// ground truth class, or out-of-view position goes to the planner or the VLM.
const rad=Math.PI/180
export function sight(s,point,range) {
  const dx=point.x-s.x,dz=point.z-s.z,dy=point.y-s.y-(s.ground?1.18:-.36)
  const d=Math.hypot(dx,dz,dy)
  if (d>range || d<.5) return null
  const yaw=(s.yaw+s.pan)*rad,pitch=s.cameraPitch*rad,roll=(s.cameraRoll||0)*rad
  const right=dx*Math.cos(yaw)+dz*Math.sin(yaw)
  const ahead=dx*Math.sin(yaw)-dz*Math.cos(yaw)
  const up=dy*Math.cos(pitch)-ahead*Math.sin(pitch)
  const depth=ahead*Math.cos(pitch)+dy*Math.sin(pitch)
  if(depth<=0) return null
  const h=depth*Math.tan((s.cameraFov || (s.ground?38:54.5))*rad/2)
  const u=(right*Math.cos(roll)+up*Math.sin(roll))/(h*16/9)
  const v=(up*Math.cos(roll)-right*Math.sin(roll))/h
  if(Math.abs(u)>1 || Math.abs(v)>1) return null
  for(let k=3;k<d-1;k+=3) {
    const t=k/d
    if(Math.max(waterLevel,height(s.x+dx*t,s.z+dz*t))>point.y-dy*(1-t)) return null
  }
  const quality=1/(1+d/range+.6*Math.hypot(u,v))
  return {quality,d}
}

export function createSensors({wildlife,particles,buildings}) {
  return (s,time)=>{
    let best=null
    const previous=s.navigation?.contact || s.survey?.contact
    function measure(x,y,z,range) {
      const reading=sight(s,{x,y,z},range)
      if (!reading) return
      const {d,quality}=reading
      // Favour a nearby continuation of the last return over a second object.
      const rank=quality+(previous && Math.hypot(previous[0]-x,previous[1]-z)<5?.65:0)
      if (best && best.rank>=rank) return
      const phase=Math.floor(time*6)*3.781+s.id*4.57
      const noise=.004*d/quality
      best={x:x+noise*Math.sin(phase),z:z+noise*Math.cos(phase*1.22),quality,rank}
    }
    if(s.mission==='rescue'||s.mission==='wildlife') {
      if(wildlife.root.visible) for(const actor of wildlife.root.children) {
        if(!actor.visible) continue
        // The simulated profile sensor distinguishes upright and four-legged
        // motion only. Actual species and fire alerts require image inference.
        if(actor.userData?.person!=null && actor.userData.person!==(s.mission==='rescue'))continue
        const {x,y,z}=actor.position
        measure(x,y+.85,z,s.ground?56:305)
      }
    } else if(s.mission==='forest') {
      for(const plume of [particles.fire,particles.smoke]) {
        if(!plume.visible) continue
        const {x,y,z}=plume.position
        measure(x,y+(plume===particles.fire?12:30),z,340)
      }
    } else if(s.mission==='power' && buildings.tilted) {
      const [x,z]=towers[13]
      const centre=buildings.tower?.focus
      if(centre)measure(centre.x,centre.y,centre.z,260)
      else measure(x+8,height(x,z)+22,z,260)
    } else if(s.mission==='slide' && buildings.debris.visible) {
      const [x,z]=slideSite
      measure(x,height(x,z)+1,z,260)
    }
    return best && {x:best.x,z:best.z,quality:best.quality}
  }
}
