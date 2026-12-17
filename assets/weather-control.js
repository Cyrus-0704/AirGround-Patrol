import {forecasts,weatherState} from './weather.js'

const paths={
  clear:'<circle cx="12" cy="12" r="4"/><path d="M12 1v3m0 16v3M1 12h3m16 0h3M4.2 4.2l2.2 2.2m11.2 11.2 2.2 2.2m0-15.6-2.2 2.2M6.4 17.6l-2.2 2.2"/>',
  cloudy:'<path d="M6 18a4.5 4.5 0 0 1 .1-9A6.5 6.5 0 0 1 18.8 10 4 4 0 1 1 19 18Z"/>',
  fog:'<path d="M3 6h11m3 0h4M1 10h22M3 14h7m3 0h8M6 18h12"/>',
  rain:'<path d="M5 14a4 4 0 0 1 1-8 6.4 6.4 0 0 1 12.1 2A3.4 3.4 0 1 1 19 15M13 10l-4 6h5l-4 6M6 17l-1 3m14-3-1 3"/>',
  gust:'<path d="M2 8h10a3 3 0 1 0-3-3M2 12h17a3 3 0 1 0-3-3M3 16h10a3 3 0 1 1-3 3"/>'
}
const icon=k=>'<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">'+paths[k]+'</svg>'
const compass=['北','东北','东','东南','南','西南','西','西北']
export function weatherControl(control) {
  const link=document.createElement('link')
  link.rel='stylesheet'
  link.href='/assets/weather.css'
  document.head.append(link)
  const card=document.createElement('form')
  card.popover='auto'
  card.className='sky-picker'
  card.setAttribute('aria-label','模拟天气设置')
  card.innerHTML='<h3>模拟天气</h3><div class="sky-options">'+Object.entries(forecasts)
    .map(([id,f])=>'<button type="button" data-sky="'+id+'">'+icon(id)+f.label+'</button>').join('')+
    '</div><label>基础风速 <output></output><input name="speed" type="range" min="0" max="18" step="1"></label>'+
    '<label>平均来向 <output></output><input name="direction" type="range" min="0" max="359" step="1"></label>'+
    '<small>局地风随位置和高度变化，阵风可短时反向。↑ 表示上升气流，↓ 表示下沉气流。</small>'+
    '<footer><button type="button">取消</button><button type="submit">应用到全场</button></footer>'
  document.body.append(card)
  const {speed,direction}=card.elements
  const [velocity,bearing]=card.querySelectorAll('output')
  let draft,active,disabled
  function preview() {
    velocity.value=speed.value+' m/s'
    bearing.value=compass[Math.round(direction.value/45)%8]+'风 · '+direction.value+'°'
  }
  function choose({preset,speed:v,direction:a}) {
    draft=preset
    speed.value=v
    direction.value=a
    for(const button of card.querySelectorAll('[data-sky]')) button.setAttribute('aria-pressed',button.dataset.sky===preset)
    preview()
  }
  card.oninput=preview
  card.querySelector('footer button').onclick=()=>card.hidePopover()
  for(const button of card.querySelectorAll('[data-sky]')) button.onclick=()=>choose(weatherState(button.dataset.sky))
  card.onsubmit=e=>{
    e.preventDefault()
    if (!disabled) control.command('SET_WEATHER',undefined,{preset:draft,speed:+speed.value,direction:+direction.value})
    card.hidePopover()
  }
  const toggles=[...document.querySelectorAll('.weatherHost')].map(host=>{
    const b=document.createElement('button')
    b.type='button'
    b.className='sky-toggle'
    b.setAttribute('aria-label','设置模拟天气')
    b.innerHTML=icon('cloudy')+'天气'
    b.disabled=true
    b.onclick=()=>{
      if (!active || disabled) return
      choose(active)
      const r=b.getBoundingClientRect()
      card.showPopover()
      card.style.left=Math.max(8,Math.min(innerWidth-card.offsetWidth-8,r.left))+'px'
      card.style.top=Math.max(8,Math.min(innerHeight-card.offsetHeight-8,r.bottom+9))+'px'
    }
    host.append(b)
    return b
  })
  return {update(state,unavailable) {
    if (state && (!Object.hasOwn(forecasts,state.preset) || !Number.isFinite(state.speed) ||
      !Number.isFinite(state.direction))) state=null
    disabled=!!unavailable || !state
    if (disabled && card.matches(':popover-open')) card.hidePopover()
    const same=state && active && state.preset===active.preset && state.speed===active.speed && state.direction===active.direction
    active=state
    for (const b of toggles) {
      b.disabled=disabled
      if (same) continue
      b.innerHTML=state ? icon(state.preset)+forecasts[state.preset].label+' <span>'+state.speed+' m/s</span>' : icon('cloudy')+'天气'
      b.title=state ? '调整全场天气 · 来向 '+state.direction+'°' : '暂无气象数据'
    }
  }}
}
