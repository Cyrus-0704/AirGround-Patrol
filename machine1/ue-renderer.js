import {height,waterLevel,patrolHeight} from '../assets/terrain.js'
import {mapTrees} from './ground-path.js'
import {viewHeading} from './instruments.js'
import {colors} from '../assets/fleet.js'

const url='http://127.0.0.1:18763',rad=Math.PI/180
const options={credentials:'omit',cache:'no-store'}
const wide=2*Math.atan(Math.tan(85*rad/2)*9/16)/rad
const horizontal=f=>2*Math.atan(Math.tan(f*rad/2)*16/9)/rad
function onboard(s,width){
  return [s.x,s.z,s.y+(s.ground?1.18:-.36),-(s.cameraRoll||0),s.cameraPitch??-s.gimbal,
    s.yaw+s.pan-90,horizontal(s.cameraFov||(s.ground?38:wide)),width,s.id]
}
function external(s,view,orbit,width){
  const yaw=viewHeading(s,view,orbit.angle)-90
  const dist=orbit.radius*Math.cos(orbit.elevation)
  const x=s.x-dist*Math.cos(yaw*rad),z=s.z-dist*Math.sin(yaw*rad)
  const y=Math.max(height(x,z)+2,s.y+orbit.radius*Math.sin(orbit.elevation))
  const pitch=Math.atan2(s.y+(view==='chase'?.68:0)-y,dist)/rad
  return [x,z,y,0,pitch,yaw,horizontal(57),width,0]
}
// Project navigation overlays only onto the operator display, never into camera video.
function guides(ctx,camera,drones,scope,selected){
  if(scope.mode==='none')return
  const [x,z,y,,pitch,yaw,fov]=camera
  const cy=Math.cos(yaw*rad),sy=Math.sin(yaw*rad),cp=Math.cos(pitch*rad),sp=Math.sin(pitch*rad)
  const {width:w,height:h}=ctx.canvas,f=w/2/Math.tan(fov*rad/2)
  function project(X,Z,Y){
    const a=(X-x)*cy+(Z-z)*sy,b=Y-y,d=a*cp+b*sp
    if(d<1)return null
    return [w/2+f*((Z-z)*cy-(X-x)*sy)/d,h/2-f*(b*cp-a*sp)/d]
  }
  ctx.save()
  for(const d of drones){
    if(!scope.visible(d.id))continue
    const s=d.state,route=s.navigation||s.pad||s.homeLeg||s.reentry?[s.via?.[0]||d.target]:d.route
    if(!route?.length)continue
    ctx.strokeStyle=colors[d.id-1]
    ctx.lineWidth=d.id===selected?3:1.5
    ctx.globalAlpha=d.id===selected?.85:.45
    ctx.beginPath()
    let last=route.length===1?project(s.x,s.z,s.y):null
    if(last)ctx.moveTo(...last)
    for(const [a,b] of route){
      const p=project(a,b,Math.max(waterLevel,height(a,b))+(s.ground?.2:s.homeLeg||s.pad?1.1:patrolHeight(d.id)))
      if(p){if(last)ctx.lineTo(...p);else ctx.moveTo(...p)}
      last=p
    }
    ctx.stroke()
  }
  ctx.restore()
}
export async function connectUE(canvas,loading){
  loading.hidden=false
  loading.textContent='正在连接 UE5 渲染器…'
  for(;;){
    try{
      const res=await fetch(url+'/trunks',{...options,signal:AbortSignal.timeout(6000)})
      if(!res.ok)throw Error(res.status)
      const cells=await res.json()
      mapTrees(cells.map(([x,z,array])=>({mesh:{geometry:{boundingSphere:{center:{x,z}},attributes:{tree:{array}}}}})))
      break
    }catch{
      loading.textContent='等待本机 UE5 渲染器 · 请启动 ue5/Web.cmd'
      await new Promise(resolve=>setTimeout(resolve,1500))
    }
  }
  loading.textContent='UE5 正在生成首帧…'
  const ctx=canvas.getContext('2d',{alpha:false})
  let busy=false,next=0,count=0,turn=0
  return {
    frames(){const n=count;count=0;return n},
    async draw({now,drones,selected,view,orbit,preset,streams,active,scope,current}){
      if(busy||now<next)return
      busy=true
      const images=[],encoded=[]
      try{
        const s=drones[selected-1].state
        const width=canvas.clientWidth>1280?1920:1280
        const camera=view==='first'?onboard(s,width):external(s,view,orbit,width)
        const due=streams.filter(t=>t.ready&&(t.capture||t.due<=now))
        const priority=t=>t.capture?4:t.driving?3:active(t.id)?2:1
        due.sort((a,b)=>priority(b)-priority(a)||a.due-b.due)
        const picked=due.slice(0,1)
        // Reserve a rotating slot for the full fleet even under continuous pilot demand.
        const other=due.find(t=>!active(t.id)&&t!==picked[0])
        const second=due[1]
        if(second)picked.push(++turn%2===0&&other?other:second)
        const jobs=picked.map(t=>({t,gen:t.generation,state:{...drones[t.id-1].state}}))
        const views=[camera,...jobs.map(({t,state})=>onboard(state,t.canvas.width))]
        const poses=drones.map(({state:p})=>[p.x,p.z,p.y,p.roll,p.pitch,p.yaw-90,p.cameraPitch??-p.gimbal,p.pan,p.mode,p.battery,p.altitude,p.speed])
        const res=await fetch(url+'/render',{...options,method:'POST',signal:AbortSignal.timeout(4000),
          body:JSON.stringify({selected,views,poses,preset})})
        if(!res.ok)throw Error('UE5 HTTP '+res.status)
        const buf=await res.arrayBuffer(),data=new DataView(buf)
        let offset=0
        for(const v of views){
          const len=data.getUint32(offset);offset+=4
          encoded.push(new Uint8Array(buf,offset,len))
          const image=await createImageBitmap(new Blob([encoded.at(-1)],{type:'image/jpeg'}))
          images.push(image);offset+=len
          if(image.width!==v[7]||image.height!==v[7]*9/16)throw Error('UE5 frame size')
        }
        if(current()){
          const h=width*9/16
          if(canvas.width!==width||canvas.height!==h){canvas.width=width;canvas.height=h}
          ctx.drawImage(images[0],0,0)
          if(view!=='first')guides(ctx,camera,drones,scope,selected)
          loading.hidden=true
          count++
        }
        jobs.forEach(({t,gen,state},i)=>{
          if(!t.ready||gen!==t.generation)return
          const fps=active(t.id)?t.fps:1
          t.draw(images[i+1],state,performance.now(),fps,encoded[i+1])
          t.due=now+1000/fps
        })
      }catch(e){
        console.warn('UE5 render',e)
        loading.hidden=false
        loading.textContent='UE5 画面中断 · 正在重连'
        next=performance.now()+900
      }finally{
        for(const image of images)image.close()
        busy=false
      }
    }
  }
}
