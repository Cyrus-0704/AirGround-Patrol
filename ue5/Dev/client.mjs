import fs from 'node:fs'
import {fileURLToPath} from 'node:url'
import {randomUUID} from 'node:crypto'
import {setTimeout as wait} from 'node:timers/promises'
const dir=fileURLToPath(new URL('../Saved/LinxunDev/',import.meta.url))
const [op='status',arg,...rest]=process.argv.slice(2)
try{
 if(op==='workers'||op==='reload-all'){
  const workers=[]
  for(const name of fs.readdirSync(dir).filter(n=>/^worker-\d+\.json$/.test(n))){
   try{
    const w=JSON.parse(fs.readFileSync(dir+name,'utf8'))
    process.kill(w.pid,0)
    workers.push(w)
   }catch{/* stale process record */}
  }
  if(op==='reload-all'){
   if(!workers.length)throw Error('No live flight workers')
   fs.writeFileSync(dir+'reload.flag',String(Date.now()))
  }
  console.log(JSON.stringify({requested:op==='reload-all',workers},null,2))
  process.exit(0)
 }
 const {session,pid}=JSON.parse(fs.readFileSync(dir+'session.json','utf8'))
 process.kill(pid,0)
 if(op==='ping'){console.log(pid);process.exit(0)}
 let args={}
 if(op==='get'||op==='check-patch')args.label=arg
 if(op==='list')args.filter=arg??''
 if(op==='patch')args={...JSON.parse(rest.join(' ')),label:arg}
 if(op==='shot')args={camera:arg??'base',native:rest.includes('--native')}
 if(op==='import')args={file:fs.realpathSync(arg),group:rest[0]??'Local'}
 const id=dir+randomUUID(),until=Date.now()+105000
 fs.writeFileSync(id+'.tmp',JSON.stringify({session,op,args,until:until/1000}))
 fs.renameSync(id+'.tmp',id+'.request')
 while(!fs.existsSync(id+'.reply')){
  if(Date.now()>until){fs.rmSync(id+'.request',{force:true});throw Error('Editor timeout. Check its modal dialogs and Saved/Logs/Linxun.log.')}
  await wait(100)
 }
 const r=JSON.parse(fs.readFileSync(id+'.reply','utf8'));fs.unlinkSync(id+'.reply')
 console.log(JSON.stringify(r,null,2))
 if(!r.ok)process.exitCode=1
}catch(e){console.error(e.message);process.exitCode=1}
