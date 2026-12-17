import assert from 'node:assert/strict'
import {surfaceHeight} from '../assets/terrain.js'
import {attachments,bases,damagedTower as mark,towerPoint,restingAngle,fallAngle,hangingEnd,wireHeight} from '../assets/tower.js'
const fixed=towerPoint(0,-3.6,8)
let closest=Infinity,wire=Infinity,peak=0
for(let i=0;i<=225;i++) {
  const a=fallAngle(i/60)
  assert(a>=0 && a<=restingAngle)
  peak=Math.max(peak,a)
  assert.deepEqual(towerPoint(a,-3.6,8),fixed)
  for(const [x,h] of attachments) {
    const p=towerPoint(a,x,h),e=hangingEnd(x,h,a)
    closest=Math.min(closest,p[1]-surfaceHeight(p[0],p[2]))
    if(x)assert(Math.abs(Math.hypot(...e.map((v,k)=>v-p[k]))-2)<1e-6)
    for(const id of [mark-1,mark+1]) {
      const [u,y,v]=bases[id]
      let last
      for(let k=0;k<=52;k++) {
        const t=k/52,l=u+x+(e[0]-u-x)*t,r=v+(e[2]-v)*t
        const h0=y+h-(x?2:0)
        const b=wireHeight(l,h0+(e[1]-h0)*t,r,4.25+7.8*Math.sin(a),t)
        if(last)for(let j=1;j<=4;j++){
          const f=j/4
          const ground=surfaceHeight(l+(last[0]-l)*f,r+(last[2]-r)*f)
          wire=Math.min(wire,b+(last[1]-b)*f-ground)
        }
        last=[l,b,r]
      }
    }
  }
}
assert(closest>=.459 && closest<.47 && wire>0)
assert(peak===restingAngle && fallAngle(4)===restingAngle)
console.log('PASS fixed foundation, folding bay, insulators, terrain contact and conductor clearance',wire.toFixed(3),'m')
