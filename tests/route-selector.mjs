import assert from 'node:assert/strict'
import {assertPaired} from './paired.js'
import {routeGroups,RouteSelection} from '../assets/route-layers.js'
import {ids,missions,rescueIds} from '../assets/fleet.js'
import {world} from '../assets/terrain.js'

const options=routeGroups.flatMap(g=>g.areas)
const listed=options.flatMap(a=>a[2]).sort((a,b)=>a-b)
assert.deepEqual(listed,ids)
for(const [i,group] of routeGroups.entries()) {
  for(const [, ,list] of group.areas){
    for(const id of list)assert.equal(missions[id-1],['forest','power','slide','wildlife','rescue'][i])
    if(list.length===2)assertPaired(world.routes[list[0]-1],world.routes[list[1]-1])
  }
}
const scope=new RouteSelection(ids)
scope.selected=31
scope.choose('none')
for(const id of options.find(([name])=>name==='东北林区')[2])scope.toggle(id,true)
assert.deepEqual(ids.filter(id=>scope.visible(id)),[1,2])
for(const id of rescueIds)scope.toggle(id,true)
assert.deepEqual(ids.filter(id=>scope.visible(id)),[1,2,...rescueIds])
assert.equal(scope.selected,31)
scope.choose('selected')
assert.deepEqual(ids.filter(id=>scope.visible(id)),[31])
console.log('PASS five missions, area selection and independent pilot selection for 31 devices')
