import assert from 'node:assert/strict'
import {lightningClock,drawLightning,thunderDelay} from '../machine1/thunder.js'
const camera=[0,0,100,0,-12,0,80,1280,0]
const sounds=[],storm=lightningClock(()=>0,d=>sounds.push(d),()=>.5)
const rain={preset:'rain'}
assert.equal(storm(0,rain,camera),null)
const bolt=storm(2400,rain,camera)
assert.equal(storm(2500,rain,camera),bolt)
assert.equal(sounds.length,1)
assert.equal(thunderDelay(686),2)
let lines=0,glow=0
const ctx={canvas:{width:1280,height:720},save(){},restore(){},beginPath(){},stroke(){},fillRect(){glow++},moveTo(){},lineTo(){lines++}}
drawLightning(ctx,camera,bolt,2600)
assert.ok(lines>=32&&glow===1)
drawLightning(ctx,camera,bolt,3500)
assert.equal(glow,1)
assert.equal(storm(3600,rain,camera),null)
assert.ok(storm(20000,rain,camera))
assert.equal(sounds.length,2)
for(const preset of ['clear','gust','fog','cloudy'])assert.equal(storm(20020,{preset},camera),null)
assert.equal(storm(21000,rain,camera),null)
console.log('PASS lightning timing, camera projection, sound delay, repeat and weather reset')
