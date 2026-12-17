import assert from 'node:assert/strict'
import {createFeeds} from '../machine3/frontend/feeds.js'
import {ids,UAV_COUNT,isGround,vehicleName} from '../assets/fleet.js'
assert.equal(ids.length,31)
assert.equal(UAV_COUNT,26)
assert(!isGround(26) && isGround(27))
assert.equal(vehicleName(26),'UAV-26')
assert.equal(vehicleName(27),'UGV-01')
const finalCar=ids.at(-1)
assert.equal(vehicleName(finalCar),'UGV-05')

// Deterministic transport/decoder timing, independent of a GPU, WebSocket or wall clock.
let now=10000, selected=1, decoded=0
globalThis.performance={now:()=>now}
Date.now=()=>1700000000000+now
const nodes=new Map()
globalThis.document={getElementById(id) {
  if(!nodes.has(id)) nodes.set(id,{hidden:false,getContext:()=>({drawImage(){now+=3}})})
  return nodes.get(id)
}}
const queue=[],decoders=[]
globalThis.window=globalThis
globalThis.EncodedVideoChunk=class {constructor(data){Object.assign(this,data)}}
globalThis.VideoDecoder=class {
  constructor({output,error}){this.output=output;this.error=error;decoders.push(this)}
  configure(config){this.config=config}
  decode({timestamp}){
    decoded++
    queue.push(()=>this.output({timestamp,displayWidth:640,displayHeight:360,close(){}}))
  }
  close(){this.state='closed'}
}
const feeds=createFeeds(()=>{},()=>selected,()=>{})
feeds.setCount(ids.length)
function send(id,age,clock=0,replay=false) {
  const h=new TextEncoder().encode(JSON.stringify({
    timestamp:Date.now()-age+clock,uav_id:id,run_id:'test',frame_id:1,width:640,
    height:360,codec:'avc1.42001f',keyframe:true,payload_len:1
  }))
  const packet=new Uint8Array(5+h.length)
  new DataView(packet.buffer).setUint32(0,h.length)
  packet.set(h,4)
  feeds.packet(packet.buffer,replay)
}
function finish(ms){now+=ms;queue.shift()()}
for(const id of ids)send(id,58)
assert.equal(decoded,1)
assert.equal(decoders[0].config.hardwareAcceleration,'prefer-software')
assert.equal(decoders[0].config.optimizeForLatency,true)
finish(12)
assert.equal(feeds.stats(false).delay,73) // 58 transport + 12 decode + 3 draw
assert.equal(nodes.get('videoCount').textContent,'31 / 31')
assert(feeds.fresh(1))
feeds.focus(1)
assert(!feeds.fresh(1),'a pre-takeover frame cannot authorise control')
now+=1200
send(1,1100)
finish(5)
assert(!feeds.fresh(1),'late transport')
send(1,22)
finish(402)
assert(!feeds.fresh(1),'decoder backlog')
send(1,22)
finish(9)
assert(feeds.fresh(1))
now+=391
assert(!feeds.fresh(1),'425 ms expiration includes queued time')

send(1,10)
selected=finalCar
feeds.focus(finalCar)
finish(6)
assert(!feeds.fresh(finalCar),'trailing frames from another channel are ignored')
for(const skew of [6000,-3500]){
  feeds.reset()
  const time=Date.now()
  feeds.clock(time,time+skew+10,time+20)
  feeds.clock(time,time+skew+320,time+410) // asymmetric burst must not displace a better sample
  now+=110
  send(finalCar,60,skew)
  finish(8)
  assert.equal(feeds.stats(false).delay,71)
  assert(feeds.fresh(finalCar))
  assert.match(nodes.get('videoCount').textContent,/UGV-05/)
  send(finalCar,490,skew)
  finish(4)
  assert(!feeds.fresh(finalCar))
}
feeds.focus(0)
feeds.reset()
selected=1
feeds.setCount(3)
send(finalCar,10)
assert.equal(queue.length,0,'out-of-range channel in three-camera replay')
send(1,120000,0,true)
finish(6)
assert.equal(feeds.stats(true).delay,null)
assert.equal(nodes.get('videoCount').textContent,'1 / 3')
// If this browser has no software decoder, request a fresh IDR and let it
// choose a supported decoder. Old callbacks must not renew driving rights.
decoders.at(-1).error({name:'NotSupportedError'})
assert(!feeds.fresh(1))
send(1,10)
assert.equal(decoders.at(-1).config.hardwareAcceleration,'no-preference')
assert.equal(decoders.at(-1).config.optimizeForLatency,true)
finish(7)
assert(feeds.fresh(1))
console.log('PASS single decoder, capture-to-draw delay, stale frames, channel isolation, clock skew, replay')
