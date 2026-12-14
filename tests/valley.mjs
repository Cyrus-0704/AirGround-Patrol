import assert from 'node:assert/strict'
import {villages,slideZ,slideSite,slideArea,debrisDepth,world,height,waterDistance,routes} from '../assets/terrain.js'

const village=villages.find(v=>v.name==='松林村')
assert(village.x<0 && village.z>1300 && waterDistance(village.x,village.z)>village.r)
assert.equal(height(village.x,village.z),village.level)
const [left,top,w,h]=slideArea
let previous=Infinity, narrow=Infinity
for(let x=-1585;x<=-1000;x++){
  const z=slideZ(x),y=height(x,z)
  assert(x>left && x<left+w && z>top && z<top+h)
  assert(y<previous,'uphill step at '+x)
  previous=y
  narrow=Math.min(narrow,debrisDepth(x,z))
}
assert(narrow>2,'bare gap along channel')
function width(x){
  let total=0
  for(let z=top;z<top+h;z++) if(debrisDepth(x,z)>0)total++
  return total
}
assert(width(-1070)>2*width(-1320))
assert(debrisDepth(...slideSite)>0)
assert(world.songlinRoad.filter(p=>debrisDepth(...p)>0).length>=10)
assert(routes.slide[0].some(p=>p===slideSite))
assert(routes.slide[1].some(([x,z])=>x===village.x && z===village.z))
console.log('PASS Songlin: downhill channel, continuous deposit, wider fan, road crossing and inspection routes')
