// Direction follows meteorological convention. The world uses +X east, +Z south.
export const forecasts = {
  clear:  {label:'晴朗', speed:3, direction:295, cloud:.10, rain:0,   fog:.00048, gust:.15},
  cloudy: {label:'多云', speed:6, direction:245, cloud:.65, rain:0,   fog:.00082, gust:.23},
  fog:    {label:'浓雾', speed:2, direction:25,  cloud:.83, rain:0,   fog:.0042,  gust:.12},
  rain:   {label:'降雨', speed:8, direction:135, cloud:1,   rain:1,   fog:.00185, gust:.31},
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

// A continuous wind field, so neighbouring aircraft experience correlated gusts.
// At the landing pad the effect tapers to zero. This is a simulator, not a weather forecast.
export function sampleWind(weather, x, z, altitude, seconds, out) {
  if (!weather || !weather.speed) {
    out.windX=out.windZ=out.windSpeed=out.windDir=0
    return
  }
  const phase=x*.008+z*.005+seconds*.82
  const gust=.65*Math.sin(phase)+.35*Math.sin(phase*2.37+z*.014+seconds*.69)
  const shear=Math.min(1.18,Math.max(0,(altitude-1.1)/10)**.085)
  const speed=weather.speed*shear*(1+weather.gust*gust)
  const direction=weather.direction+weather.gust*(22*Math.cos(phase*.76)+9*Math.sin(seconds*2.1+x*.006))
  const angle=direction*Math.PI/180
  out.windX=-Math.sin(angle)*speed
  out.windZ=Math.cos(angle)*speed
  out.windSpeed=speed
  out.windDir=(direction+360)%360
}
