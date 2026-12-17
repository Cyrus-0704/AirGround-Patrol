import {targetLabel} from '../assets/terrain.js'
import {windLabel} from '../assets/weather.js'
// The HUD is drawn only over the display, never over a transmitted camera feed.
const headings=['北','东北','东','东南','南','西南','西','西北']
const angle=n=>((n%360)+360)%360
const wrap=n=>angle(n+180)-180
const bearing=(x,z)=>angle(Math.atan2(x,-z)*180/Math.PI)

export function viewHeading(state,view,orbitRadians) {
  if(view==='first') return angle(state.yaw+state.pan)
  return angle(state.yaw+orbitRadians*180/Math.PI)
}

// The chase camera has its own orientation. Never import a pre-existing gimbal offset.
export function moveOrbit(orbit,pad,dt) {
  if (!pad) return
  const turn=dt*Math.PI/4
  orbit.angle+=(pad.lookX||0)*turn
  orbit.elevation=Math.min(1.5,Math.max(-.17,orbit.elevation+(pad.lookY||0)*turn))
}

export function guidance(drone,viewYaw) {
  const {x,z}=drone.state
  const [tx,tz]=drone.target
  const distance=Math.hypot(tx-x,tz-z)
  if(distance<.75) return {distance,direction:null,relative:null}
  const direction=bearing(tx-x,tz-z)
  return {distance,direction,relative:wrap(direction-viewYaw)}
}

export function instruments(compass,altimeter) {
  const scale=2
  const ctx=compass.getContext('2d')
  compass.width=390*scale
  compass.height=54*scale
  ctx.scale(scale,scale)
  const gauge=altimeter.getContext('2d')
  altimeter.width=160*scale
  altimeter.height=150*scale
  gauge.scale(scale,scale)
  const text=(id,s)=>{document.getElementById(id).textContent=s}
  return function show(drone,mode,viewYaw) {
    const state=drone.state
    const yaw=angle(viewYaw)
    const home=state.homeLeg || state.station
    const {distance,direction,relative}=guidance(drone,yaw)
    text('navTarget',targetLabel(state)+(home||state.reentry||state.navigation||drone.route.length===1?'':' / '+drone.route.length))
    text('navDistance',distance<1000 ? Math.round(distance)+' m':(distance/1000).toFixed(2)+' km')
    text('compassText',direction===null?'已到达':headings[Math.round(direction/45)%8]+' · '+Math.round(direction)%360+'°')
    const arrow=document.getElementById('routeArrow')
    arrow.toggleAttribute('hidden',relative===null)
    arrow.style.transform='rotate('+(relative??0)+'deg)'
    const wind=state.windDir
    document.getElementById('windArrow').style.transform='rotate('+wrap(wind+180-yaw)+'deg)'
    text('windAtCraft',windLabel(state))
    text('elapsed',[Math.floor(state.flightSeconds/60),Math.floor(state.flightSeconds%60)].map(v=>String(v).padStart(2,'0')).join(':'))
    text('vertical',Math.abs(state.verticalSpeed)<.05 ? '0.0' : (state.verticalSpeed>0 ? '+' : '')+state.verticalSpeed.toFixed(1))
    text('groundSpeed',state.horizontalSpeed.toFixed(1))
    text('cruiseLabel',mode)
    text('altitudeSea',state.y.toFixed(0)+' m')
    text('pitch',state.pitch.toFixed(1)+'°')
    text('roll',(Math.abs(state.roll)<.05?'0.0':(-state.roll).toFixed(1))+'°')
    ctx.clearRect(0,0,390,54)
    ctx.textAlign='center'
    ctx.fillStyle='#ffffffed'
    ctx.font='bold 12px "Microsoft YaHei UI", sans-serif'
    ctx.shadowColor='#06161d'
    ctx.shadowBlur=4
    for(let a=Math.floor(yaw/5)*5-40;a<yaw+43;a+=5) {
      const x=195+4.5*(a-yaw)
      const major=a%15===0
      ctx.fillRect(x,17,1.5,major?11:5)
      if(major && Math.abs(x-195)>48) ctx.fillText(a%45===0?headings[angle(a)/45]:angle(a),x,43)
    }
    ctx.shadowBlur=0
    ctx.fillStyle='#081821d9'
    ctx.beginPath()
    ctx.roundRect(165,14,60,32,5)
    ctx.fill()
    ctx.fillStyle='#8ef9d4'
    ctx.font='bold 15px Consolas,monospace'
    ctx.fillText(String(Math.round(yaw)%360).padStart(3,'0')+'°',195,35)
    if (relative!==null && Math.abs(relative)<42 && state.mode!=='LANDED') {
      const x=195+4.5*relative
      ctx.beginPath()
      ctx.moveTo(x-5,5)
      ctx.lineTo(x+5,5)
      ctx.lineTo(x,12)
      ctx.fill()
    }
    gauge.clearRect(0,0,160,150)
    gauge.save()
    gauge.translate(80,75)
    gauge.beginPath()
    gauge.arc(0,0,58,0,Math.PI*2)
    gauge.clip()
    gauge.rotate(-state.roll*Math.PI/180)
    gauge.translate(0,Math.max(-45,Math.min(45,state.pitch*1.8)))
    gauge.fillStyle='#204460'
    gauge.fillRect(-100,-105,200,106)
    gauge.fillStyle='#193d37'
    gauge.fillRect(-100,0,200,105)
    gauge.fillStyle='#b9dbeb'
    gauge.fillRect(-63,-.8,126,1.6)
    for (const y of [-36,-18,18,36]) {
      gauge.fillRect(-14,y,28,1)
      gauge.font='10px Consolas'
      gauge.fillText(String(Math.abs(y)/1.8),19,y+3)
    }
    gauge.restore()
    gauge.save()
    gauge.translate(80,75)
    for(let a=-60;a<=60;a+=10) {
      gauge.save()
      gauge.rotate(a*Math.PI/180)
      gauge.fillStyle=a===0?'#56e6c4':'#87a7bd'
      gauge.fillRect(-.75,-66,1.5,a%30===0?7:3)
      gauge.restore()
    }
    gauge.strokeStyle='#f9bb62'
    gauge.lineWidth=3
    gauge.beginPath()
    gauge.moveTo(-44,0)
    gauge.lineTo(-23,0)
    gauge.lineTo(-15,7)
    gauge.lineTo(0,-2)
    gauge.lineTo(15,7)
    gauge.lineTo(23,0)
    gauge.lineTo(44,0)
    gauge.stroke()
    gauge.restore()
  }
}
