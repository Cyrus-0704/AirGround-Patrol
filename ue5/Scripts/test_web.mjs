/** Pixel mode checks signalling without disturbing flight. Legacy mode submits a test pose. */
import assert from 'node:assert/strict'
import {createSimulation} from './simulation.mjs'
const url='http://127.0.0.1:18763'
const headers={Origin:'http://127.0.0.1:8081'}
const send=(data,origin=headers)=>fetch(url+'/render',{
  method:'POST',headers:origin,body:JSON.stringify(data),signal:AbortSignal.timeout(6000)
})
const health=await fetch(url+'/health',{headers})
assert.equal(health.status,200)
if(await health.text()==='PixelStreaming2'){
  const post=(body,origin=headers)=>fetch(url+'/state',{method:'POST',headers:origin,body:JSON.stringify(body)})
  assert.equal((await post({},{})).status,403)
  assert.equal((await post({})).status,400)
  assert.equal((await send({})).status,404)
  const ids=await new Promise((resolve,reject)=>{
    const ws=new WebSocket('ws://127.0.0.1:18765',{headers})
    const timeout=setTimeout(()=>{ws.close();reject(Error('Signalling timeout'))},5000)
    ws.onerror=()=>reject(Error('Signalling failed'))
    ws.onmessage=({data})=>{
      const m=JSON.parse(data)
      if(m.type==='config')ws.send(JSON.stringify({type:'listStreamers'}))
      if(m.type==='streamerList'){clearTimeout(timeout);ws.close();resolve(m.ids)}
    }
  })
  for(const name of ['Flight','Fleet'])assert.ok(ids.includes(name),name+' missing')
  console.log('PASS Pixel Streaming 2, state validation, Flight and Fleet registered')
}else{
assert.equal((await send({},{})).status,403)
assert.equal((await send({})).status,400)
const {poses,preset}=createSimulation().step({dt:.03,id:1})
const views=[[305,389,104,0,-10,-40,70,1280,0],[140,524,28.5,0,-16,-35,85,640,1]]
assert.equal((await send({poses,preset,selected:1,views:[...views,...views]})).status,400)
const res=await send({poses,preset,selected:1,views})
assert.equal(res.status,200)
const data=Buffer.from(await res.arrayBuffer())
let pos=0
for(const view of views){
 const size=data.readUInt32BE(pos)
 pos+=4
 const jpg=data.subarray(pos,pos+size)
 assert.equal(jpg.readUInt16BE(),0xffd8)
 assert.equal(jpg.readUInt16BE(size-2),0xffd9)
 assert.ok(size>view[7]*view[7]*.025,'Unexpectedly empty capture')
 pos+=size
}
assert.equal(pos,data.length)
console.log('PASS UE5 loopback origin, validation and dual-camera JPEG frames')
}
