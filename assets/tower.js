import {surfaceHeight,towers} from './terrain.js'

// This incident represents a folded lower bay with intact footings. Dimensions
// belong to the simulated lattice. No structural load calculation is implied.
export const damagedTower=13
export const attachments=[[-10,26],[10,26],[-8,33],[8,33],[0,40]]
export const bases=towers.map(([x,z])=>{
  let y=-Infinity
  for(const dx of [-5,5])for(const dz of [-5,5])y=Math.max(y,surfaceHeight(x+dx,z+dz))
  return [x,y+.68,z]
})

export function towerPoint(angle,x,h,z=0) {
  const [u,y,v]=bases[damagedTower],s=Math.sin(angle),c=Math.cos(angle)
  return [u-3.6+(x+3.6)*c+(h-8)*s,y+8+(h-8)*c-(x+3.6)*s,v+z]
}

// Stop at the first contact of an outer arm, not at a fixed world angle.
function contactAngle() {
  let lo=0,hi=Math.PI/2
  for(let i=0;i<22;i++) {
    const a=(lo+hi)/2
    const touches=attachments.some(([x,h])=>{
      const [u,y,v]=towerPoint(a,x,h)
      return y-surfaceHeight(u,v)<.46
    })
    if(touches)hi=a
    else lo=a
  }
  return lo
}
export const restingAngle=contactAngle()

export function fallAngle(seconds) {
  if(seconds<=0)return 0
  if(seconds<2.65)return restingAngle*(seconds/2.65)**2
  const t=seconds-2.65
  return t>=1?restingAngle:restingAngle*(1-.043*Math.exp(-5*t)*Math.abs(Math.sin(13*t)))
}

// As an insulator reaches the hillside it swings out instead of going through it.
export function hangingEnd(x,h,angle) {
  const [u,y,z]=towerPoint(angle,x,h)
  if(!x)return [u,y,z]
  const drop=Math.min(2,Math.max(0,y-surfaceHeight(u,z)-.46))
  const side=Math.sqrt(Math.max(0,4-drop*drop))
  return [u,y-drop,z-side]
}

export function wireHeight(x,y,z,sag,t) {
  return Math.max(y-4*sag*t*(1-t),surfaceHeight(x,z)+.24)
}
