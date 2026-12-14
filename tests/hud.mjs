import assert from 'node:assert/strict'
import {attitude,bankDegrees} from '../machine3/frontend/hud.js'
import {Drone} from '../machine1/drone.js'

// Record the actual canvas transform on both pitch bars, the roll pointer and text.
function check(pitch,roll,sign) {
  let angle=0,pen
  const stack=[],bars=[],labels=[],triangles=[]
  const ctx={
    save(){stack.push(angle)},restore(){angle=stack.pop()},
    rotate(v){angle+=v},translate(){},setLineDash(){},beginPath(){},stroke(){},
    fill(){},arc(){},fillText(){labels.push(angle)},
    moveTo(x,y){pen=[x,y]},
    lineTo(x,y){
      if(pen[0]===0 && x===-4 && y===pen[1]+8)triangles.push(Math.sin(angle))
      if (pen[0]>25 && x>pen[0]+5 && y===pen[1]) bars.push((x-pen[0])*Math.sin(angle))
    }
  }
  attitude(ctx,1200,700,pitch,roll)
  assert(bars.length && triangles.length && labels.length)
  assert(bars.every(value=>Math.sign(value)===sign))
  assert(triangles.every(value=>Math.sign(value)===sign))
  assert(labels.every(v=>Math.abs(v)<1e-9))
  assert.equal(angle,0)
  assert(Math.sign(bankDegrees(roll))===sign)
}
check(6.5,-34.5,1)
check(6.5,34.5,-1)
check(0,0,0)
for(const [key,sign] of [['KeyD',1],['KeyA',-1],['KeyE',1],['KeyQ',-1]]) {
  const craft=new Drone(2)
  const s=craft.state
  s.y+=77
  s.altitude+=77
  s.yaw=9
  craft.control({cmd:'TAKE_CONTROL',lease:1})
  for(let i=0;i<42;i++){
    craft.control({cmd:'MANUAL_MOVE',lease:1,keys:[key],seq:i})
    craft.lastMove=i*1000/60
    craft.step(1/60,craft.lastMove)
  }
  if(key==='KeyD'||key==='KeyA')check(s.pitch,s.roll,sign)
  else {
    assert.equal(Math.sign((s.yaw-9+540)%360-180),sign)
    assert(Math.abs(s.roll)<.01)
  }
  console.log(key,'heading',s.yaw.toFixed(1),'display bank',bankDegrees(s.roll).toFixed(1))
}
console.log('PASS right and left roll pointer, ladder slope, upright labels, isolated yaw')
