import {spawn} from 'node:child_process'
import {mkdtempSync,mkdirSync,copyFileSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createInterface} from 'node:readline'
import {once} from 'node:events'
import {setTimeout as wait} from 'node:timers/promises'
import assert from 'node:assert/strict'
const dir=mkdtempSync(join(tmpdir(),'linxun-test-'))
for(const d of ['machine1','assets','ue5/Dev','ue5/Scripts'])mkdirSync(join(dir,d),{recursive:true})
const main=join(dir,'ue5/Dev/hot.mjs'),file=join(dir,'ue5/Scripts/simulation.mjs')
const source="export {createSimulation} from "+JSON.stringify(new URL('../Scripts/simulation.mjs',import.meta.url).href)
copyFileSync(new URL('hot.mjs',import.meta.url),main)
writeFileSync(file,source)
const p=spawn(process.execPath,[main],{stdio:['pipe','pipe','pipe']})
let log=''
p.stderr.on('data',data=>log+=data)
const reader=createInterface({input:p.stdout})[Symbol.asyncIterator]()
async function tick(cmd){
 p.stdin.write(JSON.stringify({id:1,cmd,dt:.02,keys:['KeyW']})+'\n')
 const {value}=await reader.next()
 assert.ok(value,log)
 return JSON.parse(value)
}
async function until(test){
 for(let i=0;i<100;i++){
  await wait(50)
  const frame=await tick()
  if(test(frame.dev))return frame
 }
 throw Error('Timeout '+log)
}
const timer=setTimeout(()=>p.kill(),20000)
try{
 const first=await tick('TAKE_CONTROL')
 writeFileSync(file,'export !!!')
 const failed=await until(d=>d.error)
 assert.equal(failed.dev.worker,first.dev.worker)
 assert.equal(failed.dev.revision,1)
 writeFileSync(file,source)
 const next=await until(d=>d.revision===2)
 assert.equal(next.dev.pid,first.dev.pid)
 assert.notEqual(next.dev.worker,first.dev.worker)
 assert.equal(next.poses[0][8],'MANUAL')
 assert.ok(next.dev.swappedAt>0)
 assert.equal(next.dev.error,null)
 console.log('PASS watch, syntax error rollback, recovery, manual mode and clock')
}finally{
 clearTimeout(timer)
 if(p.exitCode===null && !p.signalCode){const done=once(p,'exit');p.kill();await done}
 rmSync(dir,{recursive:true,force:true})
}
