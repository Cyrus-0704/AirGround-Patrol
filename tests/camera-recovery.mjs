import assert from 'node:assert/strict'
import {CameraStream} from '../machine1/encoder.js'

globalThis.WebSocket={OPEN:1}
const sent=[],socket={readyState:1,bufferedAmount:0,send(b){
 const len=new DataView(b.buffer).getUint32(0)
 sent.push(JSON.parse(new TextDecoder().decode(b.subarray(4,4+len))))
}}
const canvas={getContext:()=>({drawImage(){}})}
const s=new CameraStream(canvas,1,'test',()=>socket,()=>{})
s.driving=true
let output,queue=[]
globalThis.VideoEncoder=class{
 static async isConfigSupported(){return {supported:true}}
 constructor(opts){output=opts.output}
 configure(){}
 encode(frame,options){queue.push({...options,timestamp:frame.timestamp})}
}
globalThis.VideoFrame=class{constructor(_,opts){this.timestamp=opts.timestamp}close(){}}
await s.configure(640,360,20)
function frame(n,drop=false){
 s.draw(canvas,{x:0,y:0,z:0},n,20)
 const item=queue.shift()
 if(!drop)output({...item,byteLength:1,type:item.keyFrame?'key':'delta',copyTo(){}})
 return item.keyFrame
}
assert.ok(frame(0))
frame(50,true)
frame(100)
assert.deepEqual(sent.map(x=>x.frame_id),[1])
assert.ok(frame(150))
assert.equal(sent.at(-1).keyframe,true)
socket.bufferedAmount=200000
s.capture=true
frame(200)
assert.equal(s.capture,true)
socket.bufferedAmount=0
assert.ok(frame(250))
assert.equal(sent.at(-1).capture,true)
assert.ok(frame(600))
assert.equal(s.pending.size,0)
console.log('PASS dropped encoder frame, IDR recovery, socket pressure, capture retry and pilot refresh')
