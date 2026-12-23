/** Convert screen-relative stick input to the aircraft's body frame.
 * UE +Y is south. The source flight model uses clockwise degrees from north.
 */
export function screenStick(yaw,pan,view,keys){
 const axis=(a,b)=>Number(keys.includes(a))-Number(keys.includes(b))
 const x=axis('KeyD','KeyA'),f=axis('KeyW','KeyS')
 const angle=(view===2?-yaw:view===1?pan:0)*Math.PI/180
 const c=Math.cos(angle),s=Math.sin(angle)
 return {forward:f*c-x*s,right:x*c+f*s,x,f}
}
export function manualTick(d,keys,view,seq,now){
 const s=d.state
 if(s.ground){
  d.control({cmd:'MANUAL_MOVE',lease:1,time:now,seq,keys})
  return
 }
 const pad=screenStick(s.yaw,s.pan,view,keys)
 d.filterManualVelocity=()=>guardDirection(d,keys,view)
 const other=keys.filter(k=>!['KeyA','KeyD','KeyW','KeyS'].includes(k))
 d.control({cmd:'MANUAL_MOVE',lease:1,time:now,seq,keys:other,pad})
}
// Only cancel the component opposing a commanded screen direction. Retain
// forward momentum and vertical speed, and leave the browser physics untouched.
export function guardDirection(d,keys,view){
 const s=d.state
 if(s.ground||s.mode!=='MANUAL')return
 const {x,f}=screenStick(s.yaw,s.pan,view,keys)
 if(!x&&!f)return
 const angle=(view===2?0:s.yaw+(view===1?s.pan:0))*Math.PI/180
 const c=Math.cos(angle),sn=Math.sin(angle)
 for(const [sign,ux,uz] of [[x,c,sn],[f,sn,-c]]){
  if(!sign)continue
  const vel=d.vx*ux+d.vz*uz
  if(vel*sign<0){d.vx-=vel*ux;d.vz-=vel*uz}
 }
}
