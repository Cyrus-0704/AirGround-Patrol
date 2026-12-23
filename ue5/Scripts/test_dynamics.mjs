import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {fileURLToPath} from 'node:url'
const p=spawn(process.execPath,[fileURLToPath(new URL('dynamics.mjs',import.meta.url))],{stdio:['pipe','pipe','inherit']})
const reader=createInterface({input:p.stdout})[Symbol.asyncIterator]()
async function step(id,cmd,keys=[],preset='clear'){
 p.stdin.write(JSON.stringify({dt:.05,id,cmd,keys,preset})+'\n')
 const {value,done}=await reader.next()
 assert.ok(!done)
 const {poses,preset:actual}=JSON.parse(value)
 assert.equal(actual,preset)
 assert.equal(poses.length,31)
 for(const pose of poses){
  assert.equal(pose.length,12)
  assert.ok(pose.every((v,i)=>i===8?typeof v==='string':Number.isFinite(v)))
 }
 return poses
}
try {
 const first=await step(1)
 let state
 for(let i=0;i<280;i++)state=await step(1)
 assert.ok(state[0][10]>45)
 assert.ok(state[0][2]>first[0][2])
 assert.equal((await step(1,'TAKE_CONTROL',['KeyW']))[0][8],'MANUAL')
 assert.equal((await step(1,'HOVER'))[0][8],'HOVER')
 assert.equal((await step(1,'AUTO_PATROL'))[0][8],'AUTO')
 assert.equal((await step(1,'RETURN_HOME'))[0][8],'RETURN')
 assert.equal((await step(27,'TAKE_CONTROL',['KeyW'],'fog'))[26][8],'MANUAL')
 assert.notEqual((await step(2))[26][8],'MANUAL')
 console.log('PASS 31 vehicle poses, launch, manual, hover, patrol, return, rover release and fog')
} finally {p.stdin.end();reader.return();p.kill()}
