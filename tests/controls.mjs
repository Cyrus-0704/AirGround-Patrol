import assert from 'node:assert/strict'
import {pilot} from '../assets/control.js'

// No browser-specific shortcuts are sent to the operating system in this test.
globalThis.window=new EventTarget()
globalThis.document=Object.assign(new EventTarget(), {
  querySelectorAll:()=>[],querySelector:()=>modal,hidden:false,fullscreenElement:null,
  documentElement:{async requestFullscreen(){document.fullscreenElement=this}},
  async exitFullscreen(){document.fullscreenElement=null}
})
let modal=false, codes, deny=false
Object.defineProperty(globalThis,'navigator',{value:{
  userActivation:{isActive:true},
  keyboard:{async lock(list){if(deny) throw new Error('permission denied');codes=list},unlock(){codes=null}}
}})
const key=(code,ctrlKey=false,type='keydown')=>{
  const event=Object.assign(new Event(type,{cancelable:true}),{code,ctrlKey})
  window.dispatchEvent(event)
  return event.defaultPrevented
}
const flush=()=>new Promise(resolve=>setImmediate(resolve))
for(const side of ['local','remote']){
  let visible=true, streaming=true
  const log=[]
  const pad=pilot(m=>log.push(m),()=>1,side,()=>visible,()=>streaming)
  const grant={flight:true,owners:[side,'',''],leases:[9,0,0]}
  const none={flight:true,owners:['','',''],leases:[0,0,0]}
  pad.update(none)
  pad.command('TAKE_CONTROL')
  window.dispatchEvent(new Event('blur'))
  pad.update(grant)
  assert.equal(log.at(-1).cmd,'RELEASE_CONTROL')
  assert.equal(log.at(-1).lease,9)
  assert(!log.some(m=>m.cmd==='MANUAL_MOVE'))
  pad.update(none)
  await flush()
  pad.command('TAKE_CONTROL')
  pad.update(grant)
  await flush()
  assert(codes.includes('KeyW') && !codes.includes('Escape'))
  assert(key('ControlLeft',true))
  assert(key('KeyW',true))
  assert.deepEqual(log.at(-1).keys,['ControlLeft','KeyW'])
  key('KeyW',false,'keyup')
  key('ControlLeft',false,'keyup')
  assert.deepEqual(log.at(-1).keys,[])
  document.fullscreenElement=null
  document.dispatchEvent(new Event('fullscreenchange'))
  assert.equal(log.at(-1).cmd,'RELEASE_CONTROL')
  assert.equal(codes,null)
  pad.update(none)
  pad.command('TAKE_CONTROL')
  pad.update(grant)
  await flush()
  key('KeyW')
  streaming=false
  await new Promise(resolve=>setTimeout(resolve,80))
  assert.equal(log.at(-1).cmd,'RELEASE_CONTROL')
  pad.update(none)
  const n=log.length
  pad.command('TAKE_CONTROL')
  assert.equal(log.length,n)
  streaming=true
  visible=false
  for(const code of ['KeyP','KeyR','KeyH'])key(code)
  visible=true
  modal=true
  key('KeyR')
  modal=false
  assert.equal(log.length,n)
  deny=true
  pad.command('TAKE_CONTROL')
  pad.update(grant)
  await flush()
  key('ControlLeft',true);key('KeyW',true)
  assert.deepEqual(log.at(-1).keys,[])
  key('KeyC');key('KeyW')
  assert.deepEqual(log.at(-1).keys,['KeyC','KeyW'])
  key('Escape')
  assert.equal(log.at(-1).cmd,'RELEASE_CONTROL')
  deny=false
  pad.destroy()
  console.log('PASS',side,'late grant, blur, Ctrl+W, loss of video, page scope, fallback and Escape')
}

document.hasFocus=()=>true
const device={id:'Xbox',index:0,connected:true,mapping:'standard',axes:[0,0,0,0],
  buttons:Array.from({length:16},()=>({pressed:false,value:0}))}
navigator.getGamepads=()=>[device]
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))
for(const side of ['local','remote']){
  const log=[]
  const pilot2=pilot(m=>log.push(m),()=>2,side,undefined,undefined,
    ()=>({id:2,mode:'AUTO',altitude:70}))
  const online={flight:true,owners:['','',''],leases:[0,0,0]}
  pilot2.update(online)
  await wait(80)
  device.buttons[11].pressed=true
  await wait(160)
  assert.deepEqual(log.map(m=>[m.cmd,m.id,m.owner]),[['CAMERA_ROTATE',2,side]])
  device.buttons[11].pressed=false
  await wait(80)
  pilot2.update({...online,owners:['',side==='local'?'remote':'local','']})
  device.buttons[11].pressed=true
  await wait(80)
  assert.equal(log.length,1)
  device.buttons[11].pressed=false
  pilot2.destroy()
  console.log('PASS',side,'R3 only resets selected camera once and respects the other pilot')
}
