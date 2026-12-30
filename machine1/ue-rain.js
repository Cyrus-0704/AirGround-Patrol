// Rain volume in east, south, up coordinates. Shared by every UE camera.
// Recycle a fixed set of drops around each lens, with no per-frame allocations.
const span=36,half=span/2,rad=Math.PI/180
let seed=13579
function rand(){
  seed=(Math.imul(seed,1664525)+1013904223)>>>0
  return seed/4294967296
}
const drops=Array.from({length:3},(_,layer)=>{
  const a=new Float32Array([3600,2200,950][layer]*4)
  for(let i=0;i<a.length;i+=4){
    a[i]=rand()*span;a[i+1]=rand()*span;a[i+2]=rand()*span
    a[i+3]=12+rand()*6
  }
  return a
})
const wrap=x=>x-span*Math.floor((x+half)/span)
const alpha=[.17,.26,.4],widths=[.75,1.1,1.55]

export function drawStorm(ctx,camera,weather,now){
  if(weather?.preset!=='rain')return
  const [east,south,up,roll,pitch,yaw,fov]=camera
  const {width:w,height:h}=ctx.canvas
  const t=now*.001,f=w*.5/Math.tan(fov*rad*.5)
  const cy=Math.cos(yaw*rad),sy=Math.sin(yaw*rad)
  const cp=Math.cos(pitch*rad),sp=Math.sin(pitch*rad)
  const cr=Math.cos(roll*rad),sr=Math.sin(roll*rad)
  const vx=.72*weather.windX,vz=.72*weather.windZ
  const ox=vx*t-east,oz=vz*t-south
  const forward=vx*cy+vz*sy,side=vz*cy-vx*sy
  ctx.save()
  ctx.strokeStyle='#d9ecff'
  for(let layer=0;layer<drops.length;layer++){
    const points=drops[layer]
    ctx.globalAlpha=alpha[layer]
    ctx.lineWidth=Math.max(.75,widths[layer]*h/900)
    ctx.beginPath()
    for(let i=0;i<points.length;i+=4){
      const fall=points[i+3]
      const x=wrap(points[i]+ox),z=wrap(points[i+1]+oz),y=wrap(points[i+2]-fall*t-up)
      const ahead=x*cy+z*sy,depth=ahead*cp+y*sp
      if(depth<2.5||x*x+y*y+z*z>half*half)continue
      const r=z*cy-x*sy,v=y*cp-ahead*sp
      const u=(r*cr-v*sr)/depth,b=(v*cr+r*sr)/depth
      const px=w*.5+f*u,py=h*.5-f*b
      if(px<0||px>w||py<0||py>h)continue
      // Project the drop velocity through the same lens, including gimbal tilt.
      const dv=-fall*cp-forward*sp,dd=forward*cp-fall*sp
      const scale=f*(.014+.004*layer)/depth
      const dx=(side*cr-dv*sr-u*dd)*scale,dy=-(dv*cr+side*sr-b*dd)*scale
      ctx.moveTo(px,py)
      ctx.lineTo(px-dx,py-dy)
    }
    ctx.stroke()
  }
  ctx.restore()
}
