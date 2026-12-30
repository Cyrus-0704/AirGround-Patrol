import assert from 'node:assert/strict'
import {drawStorm} from '../machine1/ue-rain.js'
import {weatherState} from '../assets/weather.js'

function render(preset,time,yaw,width,pitch=-35){
  const lines=[]
  const ctx={canvas:{width,height:width*9/16},save(){},restore(){},beginPath(){},stroke(){},
    moveTo(x,y){lines.push([x,y])},lineTo(x,y){lines.at(-1).push(x,y)}}
  drawStorm(ctx,[305,389,104,0,pitch,yaw,85,width,1],weatherState(preset),time)
  assert.ok(lines.every(line=>line.length===4&&line.every(Number.isFinite)))
  return lines
}
for(const width of [640,1280,1920]){
  for(const mode of ['clear','cloudy','fog','gust'])assert.equal(render(mode,0,0,width).length,0)
  const rain=render('rain',120,0,width)
  assert.ok(rain.length>200)
  assert.notDeepEqual(rain,render('rain',170,0,width))
  assert.notDeepEqual(rain,render('rain',120,90,width))
  assert.ok(render('rain',120,0,width,-89).length>200)
}
console.log('PASS storm visibility, motion, camera rotation, overhead and 360p/720p/1080p')
