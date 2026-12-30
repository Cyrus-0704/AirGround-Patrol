import {lightningClock,drawLightning} from './thunder.js'
import {drawStorm} from './ue-rain.js'
import {height,waterLevel,patrolHeight} from '../assets/terrain.js'
import {mapTrees} from './ground-path.js'
import {viewHeading} from './instruments.js'
import {colors} from '../assets/fleet.js'
import {receive,tagReader} from './pixel-stream.js'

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
export async function connectUE(canvas,loading,signal){
  loading.hidden=false
  loading.textContent='正在连接 UE5 渲染器…'
  let pixel=false
  for(;;){
    try{
      const health=await fetch(url+'/health',{...options,signal:AbortSignal.any([signal,AbortSignal.timeout(2500)])})
      if(!health.ok)throw Error(health.status)
      pixel=(await health.text())==='PixelStreaming2'
      const res=await fetch(url+'/trunks',{...options,signal:AbortSignal.any([signal,AbortSignal.timeout(6000)])})
      if(!res.ok)throw Error(res.status)
      const cells=await res.json()
      signal.throwIfAborted()
      mapTrees(cells.map(([x,z,array])=>({mesh:{geometry:{boundingSphere:{center:{x,z}},attributes:{tree:{array}}}}})))
      break
    }catch{
      signal.throwIfAborted()
      loading.textContent='等待 UE5 · 可切换到 Three.js，或启动 ue5/Web.cmd'
      await new Promise(resolve=>setTimeout(resolve,1500))
      signal.throwIfAborted()
    }
  }
  loading.textContent='UE5 正在生成首帧…'
  const lightning=lightningClock((x,z)=>Math.max(waterLevel,height(x,z)))
  if(pixel)return pixelRenderer(canvas,loading,signal,lightning)
  const ctx=canvas.getContext('2d',{alpha:false})
  let busy=false,next=0,count=0,turn=0
  return {
    frames(){const n=count;count=0;return n},
    async draw({now,drones,selected,view,orbit,weather,streams,active,scope,current}){
      if(busy||now<next)return
      busy=true
      const images=[],encoded=[]
      try{
        const s=drones[selected-1].state
        const width=canvas.clientWidth>1280?1920:1280
        const camera=view==='first'?onboard(s,width):external(s,view,orbit,width)
        const strike=lightning(now,weather,camera)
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
          body:JSON.stringify({selected,views,poses,preset:weather.preset})})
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
        if(signal.aborted)return
        if(current()){
          const h=width*9/16
          if(canvas.width!==width||canvas.height!==h){canvas.width=width;canvas.height=h}
          ctx.drawImage(images[0],0,0)
          drawLightning(ctx,camera,strike,now)
          drawStorm(ctx,camera,weather,now)
          if(view!=='first')guides(ctx,camera,drones,scope,selected)
          loading.hidden=true
          count++
        }
        jobs.forEach(({t,gen,state},i)=>{
          if(!t.ready||gen!==t.generation)return
          const fps=active(t.id)?t.fps:1
          if(weather.preset==='rain'){
            t.context.drawImage(images[i+1],0,0)
            drawLightning(t.context,views[i+1],strike,now)
            drawStorm(t.context,views[i+1],weather,now)
            t.draw(t.canvas,state,performance.now(),fps)
          }else t.draw(images[i+1],state,performance.now(),fps,encoded[i+1])
          t.due=now+1000/fps
        })
      }catch(e){
        if(signal.aborted)return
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

// The browser owns flight simulation. Pose updates never wait for a rendered image.
function pixelRenderer(canvas,loading,signal,lightning){
  const main=document.createElement('video'),fleet=document.createElement('video')
  main.className='pixelViewport'
  main.setAttribute('aria-hidden','true')
  canvas.before(main)
  canvas.width=1920;canvas.height=1080
  const overlay=canvas.getContext('2d')
  const crop=document.createElement('canvas'),ctx=crop.getContext('2d',{alpha:false})
  const readTag=tagReader(),jobs=new Map()
  let busy=false,next=0,seq=crypto.getRandomValues(new Uint16Array(1))[0],nextAux=0
  let count=0,lastOverlay=0,turn=0,poseError=false,closing=false,lastFrame=0
  const status=msg=>{loading.hidden=false;loading.textContent='UE5 · '+msg}
  const closeMain=receive('Flight',main,()=>{
    count++
    if(!poseError)loading.hidden=true
  },status)
  function deliver(video){
    if(video.readyState<2)return
    const id=readTag(video)
    const job=jobs.get(id)
    if(!job)return
    jobs.delete(id)
    const {t,gen,state,start}=job,now=performance.now()
    if(t.generation!==gen||!t.ready||now-start>1500||start<=(t.pixelStamp??0))return
    t.pixelStamp=start
    const {width:w,height:h}=t.canvas
    if(crop.width!==w||crop.height!==h){crop.width=w;crop.height=h}
    const height=video.displayHeight??video.videoHeight,y=height*16/736
    ctx.drawImage(video,0,y,video.displayWidth??video.videoWidth,height-y,0,0,w,h)
    drawLightning(ctx,job.camera,job.strike,start)
    drawStorm(ctx,job.camera,job.weather,start)
    t.draw(crop,state,now,job.fps)
  }
  const closeFleet=receive('Fleet',fleet,deliver,msg=>console.warn('UE5 Fleet',msg))
  signal.addEventListener('abort',()=>{
    closing=true
    closeMain()
    closeFleet()
    jobs.clear()
    main.remove()
  },{once:true})
  return {
    frames(){const n=count;count=0;return n},
    async draw({now,drones,selected,view,orbit,weather,streams,active,scope}){
      if(document.hidden&&fleet.currentTime!==lastFrame){lastFrame=fleet.currentTime;deliver(fleet)}
      if(closing||busy||now<next)return
      const s=drones[selected-1].state
      const camera=view==='first'?onboard(s,1920):external(s,view,orbit,1920)
      const strike=lightning(now,weather,camera)
      if(!document.hidden&&now-lastOverlay>25){
        lastOverlay=now
        overlay.clearRect(0,0,1920,1080)
        drawLightning(overlay,camera,strike,now)
        drawStorm(overlay,camera,weather,now)
        if(view!=='first')guides(overlay,camera,drones,scope,selected)
      }
      const views=[camera]
      seq=seq%65535+1
      if(now>=nextAux){
        const pilot=streams.find(t=>t.driving)
        const due=streams.filter(t=>t.ready&&(t.capture||(t.pixelDue??0)<=now))
        const priority=t=>t.capture?4:t.driving?3:active(t.id)?2:1
        due.sort((a,b)=>priority(b)-priority(a)||(a.pixelDue??0)-(b.pixelDue??0))
        const first=due[0]
        const background=due.find(t=>!active(t.id))
        const t=first&&!pilot&&!first.capture&&background&&++turn%3===0?background:first
        if(t){
          const state={...drones[t.id-1].state},fps=active(t.id)?t.fps:1
          const lens=onboard(state,t.canvas.width)
          jobs.set(seq,{t,state,gen:t.generation,start:now,fps,weather,strike,camera:lens})
          if(jobs.size>90)jobs.delete(jobs.keys().next().value)
          views.push(lens)
          t.pixelDue=now+(pilot&&!t.driving?5000:1000/fps)
          nextAux=now+(pilot?30:37)
        }
      }
      const poses=drones.map(({state:p})=>[p.x,p.z,p.y,p.roll,p.pitch,p.yaw-90,p.cameraPitch??-p.gimbal,p.pan,p.mode,p.battery,p.altitude,p.speed])
      busy=true
      next=now+14
      try{
        const r=await fetch(url+'/state',{...options,method:'POST',signal:AbortSignal.timeout(1000),
          body:JSON.stringify({selected,views,poses,preset:weather.preset,seq})})
        if(!r.ok)throw Error('HTTP '+r.status)
        poseError=false
      }catch{
        if(closing)return
        poseError=true
        status('姿态连接中断，正在重连')
        next=performance.now()+500
      }finally{busy=false}
    }
  }
}
