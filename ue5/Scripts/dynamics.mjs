/** Local flight dynamics worker. One JSON input tick -> one complete pose snapshot. */
import {manualTick} from './controls.mjs'
import {createInterface} from 'node:readline'
import {Drone} from '../../machine1/drone.js'
import {Rover} from '../../machine1/rover.js'
import {airTraffic} from '../../machine1/traffic.js'
import {swapPlanner,dispatcher} from '../../machine1/patrol.js'
import {ids,isGround} from '../../assets/fleet.js'
import {weatherState} from '../../assets/weather.js'
import {surfaceHeight} from '../../assets/terrain.js'
import {mapTrees} from '../../machine1/ground-path.js'
import {readFileSync} from 'node:fs'
const cells=JSON.parse(readFileSync(new URL('../Content/Python/trunks.json',import.meta.url),'utf8'))
mapTrees(cells.map(([x,z,array])=>({mesh:{geometry:{boundingSphere:{center:{x,z}},attributes:{tree:{array}}}}})))
const fleet=ids.map(id=>isGround(id)?new Rover(id):new Drone(id))
const traffic=airTraffic(fleet),swap=swapPlanner(fleet),dispatch=dispatcher(fleet)
for(const d of fleet)d.control({cmd:'AUTO_PATROL'})
let seq=0,manual=0,t=0
const allowed=['AUTO_PATROL','HOVER','RETURN_HOME','TAKE_CONTROL']
for await(const line of createInterface({input:process.stdin})){
 const {dt,id,view=0,keys=[],cmd,preset='clear'}=JSON.parse(line)
 if(!ids.includes(id)||!Number.isFinite(dt))continue
 if(manual&&manual!==id){fleet[manual-1].control({cmd:'HOVER'});manual=0}
 const d=fleet[id-1]
 if(allowed.includes(cmd)){
  d.control({cmd,lease:1,time:performance.now()})
  manual=cmd==='TAKE_CONTROL'?id:0
 }
 const now=performance.now()
 if(manual)manualTick(d,keys,view,++seq,now)
 const weather=weatherState(preset),step=Math.min(.15,Math.max(0,dt)),n=Math.max(1,Math.ceil(step/.025))
 for(let j=0;j<n;j++){
  t+=step/n;traffic(t)
  for(const unit of fleet)unit.step(step/n,now,weather)
  swap(t);dispatch(t)
 }
 const poses=fleet.map(({state:s})=>[s.x,s.z,s.y,s.roll,s.pitch,s.yaw-90,s.cameraPitch??-s.gimbal,s.pan,s.mode,s.battery,s.altitude,s.speed])
 const s=d.state,r=(s.yaw-90)*Math.PI/180,dist=s.ground?5:12
 const floor=surfaceHeight(s.x-dist*Math.cos(r),s.z-dist*Math.sin(r))
 process.stdout.write(JSON.stringify({poses,floor,id,preset})+'\n')
}
