// Direction follows meteorological convention. The world uses +X east, +Z south.
export const forecasts = {
  clear:  {label:'晴朗', speed:3, direction:295, cloud:.04, rain:0,   fog:.00036, gust:.15},
  cloudy: {label:'多云', speed:6, direction:245, cloud:.65, rain:0,   fog:.00082, gust:.23},
  fog:    {label:'浓雾', speed:2, direction:25,  cloud:.83, rain:0,   fog:.0042,  gust:.12},
  rain:   {label:'雷暴', speed:15,direction:135, cloud:1,   rain:1,   fog:.00185, gust:.74},
  gust:   {label:'阵风', speed:13,direction:85,  cloud:.56, rain:0,   fog:.00076, gust:.58}
}

export function weatherState(preset='clear', speed, direction) {
  if (!Object.hasOwn(forecasts,preset)) throw new RangeError('无效天气')
  const settings=forecasts[preset]
  speed ??= settings.speed
  direction ??= settings.direction
  if (!Number.isFinite(speed) || speed<0 || speed>18 ||
      !Number.isFinite(direction) || direction<0 || direction>=360) throw new RangeError('风场超出范围')
  const angle=direction*Math.PI/180
  return {...settings,preset,speed,direction,windX:-Math.sin(angle)*speed,windZ:Math.cos(angle)*speed}
}

// Travelling counter-rotating cells. The X current varies across Z, the Z
// current across X. Different layers shear past one another with height.
export function sampleWind(weather, x, z, altitude, seconds, out) {
  const h=Math.max(0,altitude-1.1)
  if (!weather?.speed || !h) {
    out.windX=out.windY=out.windZ=out.windSpeed=out.windDir=0
    return
  }
  const a=.015*x+.018*h-.93*seconds, b=.015*z-.016*h+1.18*seconds
  const shear=Math.min(1.18,(h/10)**.13)
  const gust=weather.gust
  const mean=1+.44*gust*Math.sin(.008*x+.005*z+.82*seconds)
  // During a squall, eddies can temporarily reverse the prevailing wind.
  const swirl=weather.speed*(weather.preset==='gust'?1.42:weather.preset==='rain'?1.32:gust)
  const vx=weather.windX*mean+swirl*Math.sin(b), vz=weather.windZ*mean-swirl*Math.sin(a)
  const scale=shear*Math.min(1,1.75*weather.speed/Math.hypot(vx,vz))
  out.windX=vx*scale
  out.windZ=vz*scale
  out.windY=.72*gust*weather.speed*shear*Math.min(1,h/4)*
    (.6*Math.cos(a+.42*seconds)+.4*Math.sin(b-.58*seconds))
  out.windSpeed=Math.hypot(out.windX,out.windZ)
  out.windDir=(Math.atan2(-out.windX,out.windZ)*180/Math.PI+360)%360
}

const compass=['北','东北','东','东南','南','西南','西','西北']
export function windLabel(s) {
  if (!Number.isFinite(s?.windSpeed)) return '—'
  const vertical=s.windY||0
  if (s.windSpeed<.05 && Math.abs(vertical)<.05) return '静风'
  const from=compass[Math.round(s.windDir/45)%8]
  const lift=Math.abs(vertical)<.05 ? '' : ' · '+(vertical>0?'↑':'↓')+Math.abs(vertical).toFixed(1)
  return from+'风 '+s.windSpeed.toFixed(1)+lift+' m/s'
}
