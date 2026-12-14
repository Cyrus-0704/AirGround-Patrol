import {onApron} from './terrain.js'
// Display state is local to a console. This module has no command channel or flight lease.
export function routeHint(plane) {
  const lane=plane?.corridor
  if(lane?.free && plane.mode==='LANDED') return plane.landing==='field' ? '原地着陆' : '机场停机坪'
  if(lane?.free && plane.mode==='MANUAL' && onApron(plane.x,plane.z)) return '停机坪上方 · 下降着陆可回场'
  if(lane?.free) return (plane.mode==='HOVER' ? '悬停' : '手动自由飞行')+' · 航道仅供参考'
  return lane?.rejoining ? '正在回到航道高度' : ''
}

export class RouteSelection {
  constructor(ids) {
    this.ids=ids
    this.selected=ids[0]
    this.mode='selected'
    this.custom=null
  }
  visible(id) {
    return this.mode==='all' || (this.mode==='selected' && id===this.selected) ||
      (this.mode==='custom' && this.custom.has(id))
  }
  choose(mode) {
    if(mode==='custom' && !this.custom?.size) this.custom=new Set([this.selected])
    this.mode=mode
  }
  toggle(id,checked) {
    if(this.mode!=='custom') this.custom=new Set(this.ids.filter(n=>this.visible(n)))
    this.mode='custom'
    if(checked) this.custom.add(id)
    else this.custom.delete(id)
    if(!this.custom.size) this.mode='none'
  }
}

export function routeLayers(buttons,colors,redraw=()=>{}) {
  const ids=colors.map((_,index)=>index+1)
  const scope=new RouteSelection(ids)
  const pad=n=>String(n).padStart(2,'0')
  const panel=document.createElement('div')
  panel.className='routePicker'
  panel.id='routePicker'
  panel.popover='auto'
  panel.setAttribute('aria-label','选择可见航道')
  panel.innerHTML='<header><strong>航道显示</strong><button type="button" aria-label="关闭航道设置">完成</button></header>'+
    '<div class="layerModes"></div><div class="layerRows"></div><p>可同时勾选多条航道。显示或隐藏航道不改变飞行模式和驾驶权。</p>'
  document.body.append(panel)
  panel.querySelector('header button').onclick=()=>panel.hidePopover()
  const modes={selected:'跟随选中',custom:'自选',all:'全部',none:'隐藏'}
  const menu=Object.entries(modes).map(([key,name])=>{
    const b=document.createElement('button')
    b.type='button'
    b.textContent=name
    b.onclick=()=>{
      scope.choose(key)
      update()
    }
    panel.querySelector('.layerModes').append(b)
    return [key,b]
  })
  const rows=ids.map(id=>{
    const row=document.createElement('label')
    row.style.setProperty('--uav',colors[id-1])
    row.innerHTML='<input type="checkbox" value="'+id+'" aria-label="显示 UAV-'+pad(id)+' 航道">'+
      '<i></i>UAV-'+pad(id)+'<small>当前机位</small>'
    const box=row.querySelector('input')
    box.onchange=()=>{scope.toggle(id,box.checked);update()}
    panel.querySelector('.layerRows').append(row)
    return {id,box,badge:row.querySelector('small')}
  })
  const anchors=buttons.map(id=>document.getElementById(id))
  let anchor
  function position() {
    const r=anchor.getBoundingClientRect()
    const left=Math.min(r.left,innerWidth-panel.offsetWidth-8)
    const y=r.bottom+panel.offsetHeight+16<=innerHeight?r.bottom+8:r.top-panel.offsetHeight-8
    panel.style.left=Math.max(8,left)+'px'
    panel.style.top=Math.max(8,y)+'px'
  }
  for(const button of anchors) {
    button.setAttribute('aria-controls',panel.id)
    button.setAttribute('aria-haspopup','dialog')
    button.onclick=()=>{
      if(panel.matches(':popover-open')) {panel.hidePopover();return}
      anchor=button
      panel.showPopover()
      position()
    }
  }
  window.addEventListener('resize',()=>{if(panel.matches(':popover-open'))position()})
  panel.ontoggle=()=>anchors.forEach(b=>b.setAttribute('aria-expanded',String(b===anchor && panel.matches(':popover-open'))))
  function update(notify=true) {
    const enabled=ids.filter(id=>scope.visible(id))
    const selection=enabled.length<=2?enabled.map(pad).join(' + '):enabled.length+' 条'
    const text={selected:'跟随 '+pad(scope.selected),all:'全部',none:'隐藏',custom:selection}[scope.mode]
    for(const button of anchors){
      button.dataset.mode=scope.mode
      button.textContent='航道 · '+text
      button.title='航道显示 · '+modes[scope.mode]+(enabled.length?' · '+enabled.map(id=>'UAV-'+pad(id)).join('、'):'')
    }
    for(const [key,b] of menu)b.setAttribute('aria-pressed',String(key===scope.mode))
    for(const {id,box,badge} of rows){
      box.checked=scope.visible(id)
      badge.hidden=id!==scope.selected
    }
    if(notify) redraw()
  }
  update(false)
  return {
    get mode(){return scope.mode},
    visible:id=>scope.visible(id),
    select(id){if(id!==scope.selected){scope.selected=id;update(false)}}
  }
}
