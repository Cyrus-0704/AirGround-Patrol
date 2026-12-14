import assert from 'node:assert/strict'
import {Drone} from '../machine1/drone.js'
import {weatherState, sampleWind} from '../assets/weather.js'
import {routes,waterLevel,riverX} from '../assets/terrain.js'

assert.throws(()=>weatherState('gust',19))
assert.throws(()=>weatherState('rain',1,-1))
assert.throws(()=>weatherState('typhoon'))
for (const [dir,x,z] of [[0,0,1],[90,-1,0],[180,0,-1],[270,1,0]]) {
  const flow=weatherState('gust',12,dir)
  assert(Math.abs(flow.windX-12*x)<1e-8 && Math.abs(flow.windZ-12*z)<1e-8)
}
const calm=weatherState('clear',0,0), storm=weatherState('gust',18,90)
const wind={}
sampleWind(storm,125,400,1.1,1,wind)
assert.equal(wind.windSpeed,0)
const hover=new Drone(2), s=hover.state
s.y+=70
s.altitude+=70
s.yaw=0
hover.control({cmd:'HOVER'})
for(let i=0;i<120;i++)hover.step(1/60,i*1000/60,calm)
assert.equal(s.horizontalSpeed,0)
const start=s.x
let maximumTilt=0
for(let i=0;i<100;i++){
  hover.step(1/60,2000+i*1000/60,storm)
  maximumTilt=Math.max(maximumTilt,Math.abs(s.roll))
}
assert(s.x<start && maximumTilt>1)
console.log('PASS easterly gust, west drift (m)',(start-s.x).toFixed(3),'correction bank (degrees)',maximumTilt.toFixed(3))
hover.route=[[riverX(454),454],[riverX(0),0]]
s.x=riverX(454)
s.z=454
hover.step(.02,4000,calm)
assert(Math.abs(s.altitude-(s.y-waterLevel))<.0001)
let landed=0
for(const fps of [20,60]) for(const direction of [0,90,180,270]){
  for(const [name,plans] of Object.entries(routes)){
    for(const id of [1,2,3]){
      const d=new Drone(id)
      d.route=plans[id-1]
      const weather=weatherState('gust',18,direction)
      d.control({cmd:'AUTO_PATROL'})
      for(let i=0;i<26*fps;i++)d.step(1/fps,i*1000/fps,weather)
      assert(d.state.altitude>=23)
      assert(d.state.flightSeconds>24)
      d.control({cmd:'RETURN_HOME'})
      for(let i=26*fps;i<136*fps && d.state.mode!=='LANDED';i++)d.step(1/fps,i*1000/fps,weather)
      assert.equal(d.state.mode,'LANDED',[name,id,direction,fps].join('/'))
      assert(Math.hypot(d.state.x-d.home[0],d.state.z-d.home[1])<.01)
      landed++
    }
  }
}
console.log('PASS terrain clearance, water surface and',landed,'gusty takeoffs and landings')
