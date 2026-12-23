import {Worker,isMainThread,parentPort} from 'node:worker_threads'
import {createInterface} from 'node:readline'
import {watch,writeFileSync,mkdirSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
const root=new URL('../',import.meta.url)
if(!isMainThread){
 const {createSimulation}=await import('../Scripts/simulation.mjs')
 const sim=createSimulation()
 parentPort.on('message',({op,data})=>{
  try{
   if(op==='tick')parentPort.postMessage({op,data:sim.step(data)})
   else if(op==='snapshot')parentPort.postMessage({op,data:sim.snapshot()})
   else if(op==='restore'){
    const probe=createSimulation()
    probe.restore(structuredClone(data))
    const result=probe.step({dt:1/60,id:data.manual||1})
    if(result.poses.length!==31||result.poses.some(p=>p.length!==12||typeof p[8]!=='string'||!p.every((v,i)=>i===8||(Number.isFinite(v)&&Math.abs(v)<10000))))throw Error('Invalid poses')
    sim.restore(data)
    parentPort.postMessage({op:'ready',t:data.t})
   }
  }catch(e){parentPort.postMessage({op:'error',error:e.stack})}
 })
 parentPort.postMessage({op:'loaded'})
}else{
 let closing=false,active,candidate,timer,deadline,attempt=0,revision=0,reloading=false,pending,reason='startup',error=null,swappedAt=0
 const watchers=[]
 const saved=new URL('Saved/LinxunDev/',root)
 mkdirSync(saved,{recursive:true})
 function status(){
  return {pid:process.pid,attempt,revision,worker:active?.threadId,reloading,reason,error,swappedAt}
 }
 function report(){
  writeFileSync(new URL('worker-'+process.pid+'.json',saved),JSON.stringify(status()))
 }
 function release(){
  reloading=false;clearTimeout(deadline)
  if(pending){active.postMessage({op:'tick',data:pending});pending=null}
  report()
 }
 function fail(w,e){
  if(w!==candidate&&w!==active)return
  error=String(e).slice(0,900);console.error(error)
  if(w===candidate){candidate=null;w.terminate();release()}
  else {report();process.exit(1)}
 }
 function start(){
  const w=new Worker(new URL(import.meta.url))
  w.on('error',e=>fail(w,e))
  w.on('exit',code=>{if(!closing)fail(w,'Worker exited '+code)})
  w.on('message',m=>{
   if(w!==active&&w!==candidate)return
   if(m.op==='error')return fail(w,m.error)
   if(m.op==='loaded'){
    if(w===active){revision=1;release()}
    else {reloading=true;active.postMessage({op:'snapshot'})}
   }else if(m.op==='snapshot'&&candidate){
    candidate.postMessage({op:'restore',data:m.data})
   }else if(m.op==='ready'&&w===candidate){
    const old=active;active=w;candidate=null;revision++;error=null;swappedAt=m.t
    old.terminate();release()
   }else if(m.op==='tick'&&w===active){
    process.stdout.write(JSON.stringify({...m.data,dev:status()})+'\n')
   }
  })
  return w
 }
 active=start();reloading=true
 function reload(file){
  clearTimeout(timer)
  timer=setTimeout(()=>{
   if(candidate||reloading){reload(file);return}
   attempt++;reason=file;error=null;candidate=start();report()
   deadline=setTimeout(()=>{if(candidate)fail(candidate,'Reload timed out')},12000)
  },350)
 }
 const paths={
  'Scripts/':['simulation.mjs','controls.mjs'],
  '../machine1/':['drone.js','rover.js','traffic.js','patrol.js','navigation.js','ground-path.js'],
  '../assets/':['weather.js','stations.js','terrain.js','corridor.js','fleet.js'],
  'Saved/LinxunDev/':['reload.flag']
 }
 for(const [dir,files] of Object.entries(paths)){
  watchers.push(watch(fileURLToPath(new URL(dir,root)),(_,f)=>{if(files.includes(f))reload(dir+f)}))
 }
 for await(const line of createInterface({input:process.stdin})){
  const data=JSON.parse(line)
  if(reloading)pending=data
  else active.postMessage({op:'tick',data})
 }
 closing=true
 for(const w of watchers)w.close()
 clearTimeout(timer);clearTimeout(deadline)
 await Promise.all([active.terminate(),candidate?.terminate()])
}
