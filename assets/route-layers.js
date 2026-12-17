import {onApron} from './terrain.js'
import {serviceLabel} from './stations.js'
import {isGround,rescueIds,vehicleName} from './fleet.js'
// Display state is local to a console. This module has no command channel or flight lease.
export function routeHint(plane) {
  if(plane?.mode==='AUTO' && plane.navigation) return plane.navigation.label
  if(plane?.reentry) return '已换电 · 返回续巡点'
  if(plane?.mode==='DIVERT') return (plane.plannedSwap?'错峰补能':'低电量')+' · 前往'+serviceLabel(plane)+' 换电'
  if(plane?.mode==='SWAP') return serviceLabel(plane)+' · 换电剩余 '+Math.ceil(plane.swapSeconds)+' 秒'
  if(plane?.mode==='EMERGENCY') return plane.ground?'电量耗尽 · 已停车':'电量耗尽 · 紧急迫降'
  if(plane?.ground) return ({LANDED:'地面站待命',AUTO:'地面巡查',RETURN:'返回车站',HOVER:'停车',MANUAL:'手动驾驶'}[plane.mode]||'地面车')+
    ' · '+(plane.brake?'制动':plane.gear==='R'?'倒车':plane.gear==='D'?'前进':'空挡')
  if(plane?.mode==='LANDED' && plane.landing==='station') return '换电站停机坪'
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
    if (!this.ids.includes(id)) return false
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

// Area names describe the actual geography rather than requiring a radio-id lookup.
export const routeGroups=[
  {name:'森林',title:'森林巡检',areas:[
    ['东北林区','碧溪湖以北 · 东部山脊',[1,2]],
    ['西北林区','西侧林谷 · 西北山脊',[11,12]],
    ['南部林区','南坡 · 松林村外围',[13,14]]
  ]},
  {name:'电网',title:'电网巡检',areas:[
    ['南段输电线','南电站至森林基地东侧',[3,4]],
    ['中段输电线','河谷中段 · 石河村方向',[15,16]],
    ['北段输电线','北电站 · 北部山地',[17,18]]
  ]},
  {name:'泥石流',title:'泥石流灾后巡检',areas:[
    ['村北冲沟','坡脚至堆积扇',[5,6]],
    ['进村道路','松林村及南侧道路',[19,20]],
    ['东侧出口','村东山脚至河谷',[21,22]]
  ]},
  {name:'动物',title:'动物巡检',areas:[
    ['林缘巡线','山脊与两岸林地',[7,8]],
    ['杉岭车站','西北地面巡查',[27]],
    ['东坡车站','东南地面巡查',[28]],
    ['林谷车站','中西部地面巡查',[29]]
  ]},
  {name:'搜救',title:'人员搜救',areas:[
    ['西北山林','西北搜索分区',[23]],['北部河谷','石河村沿线',[24]],['东北山地','东北搜索分区',[9]],
    ['西南林缘','松溪车站一带',[10]],['中南河谷','云杉村及河岸',[25]],['东南湖区','碧溪湖与东坡',[26]],
    ['石滩车站','东部地面搜救',[30]],['松溪车站','西部地面搜救',[31]]
  ]}
]
const members=group=>group.areas.flatMap(area=>area[2])
export function routeLayers(buttons,colors,redraw=()=>{},locate=null) {
  const ids=colors.map((_,index)=>index+1)
  const scope=new RouteSelection(ids)
  const panel=document.createElement('div')
  panel.className='routePicker'
  panel.id='routePicker'
  panel.popover='auto'
  panel.setAttribute('role','dialog')
  panel.setAttribute('aria-label','按任务与区域选择巡检路线')
  panel.innerHTML='<header><strong>巡检路线</strong><button type="button">完成</button></header>'+
    '<div class="layerModes"></div><div class="taskTabs" aria-label="巡检任务"></div>'+
    '<div class="routeHeading"><strong></strong><button class="showZone" type="button">搜救空域</button>'+
    '<button class="showGroup" type="button">查看整组</button></div>'+
    '<div class="layerRows"></div><p>点区域名只看该区域，勾选可叠加。不会切换驾驶设备。</p>'
  document.body.append(panel)
  const get=sel=>panel.querySelector(sel)
  const anchors=buttons.map(id=>document.getElementById(id))
  const modes={selected:'跟随选中',custom:'自选',all:'全部',none:'隐藏'}
  let anchor,group,groups=routeGroups,rows=[],tabs=[],name=''
  get('header button').onclick=()=>panel.hidePopover()
  const activeIds=()=>scope.ids.filter(id=>scope.visible(id))
  function button(parent,label,click) {
    const b=document.createElement('button')
    b.type='button'
    b.textContent=label
    b.onclick=click
    parent.append(b)
    return b
  }
  const menu=Object.entries(modes).map(([key,label])=>[key,button(get('.layerModes'),label,()=>{
    scope.choose(key)
    update()
    if(key==='all') locate?.(ids.slice(0,scope.ids.length))
    if(key==='selected')locate?.([scope.selected],true)
  })])
  function view(list) {
    scope.custom=new Set(list)
    scope.choose('custom')
    update()
    locate?.(list)
    panel.hidePopover()
  }
  get('.showZone').onclick=()=>view(rescueIds)
  get('.showGroup').onclick=()=>view(members(group))
  function checkbox(parent,label,toggle) {
    const input=document.createElement('input')
    input.type='checkbox'
    input.setAttribute('aria-label',label)
    input.onchange=()=>{toggle(input.checked);update();locate?.(activeIds())}
    parent.append(input)
    return input
  }
  function selectGroup(next) {
    group=next
    get('.routeHeading strong').textContent=group.title
    get('.showZone').hidden=group.name!=='搜救'
    get('.layerRows').replaceChildren()
    rows=group.areas.map(([title,detail,list])=>{
      const row=document.createElement('div')
      row.className='areaRow'
      const box=checkbox(row,'叠加'+title,checked=>list.forEach(id=>scope.toggle(id,checked)))
      const area=button(row,title,()=>view(list))
      area.className='viewArea'
      area.title=(locate?'定位并查看':'单独显示')+title
      const tip=document.createElement('small')
      tip.textContent=detail
      area.append(tip)
      const units=list.map(id=>{
        const unit=document.createElement('label')
        unit.style.setProperty('--uav',colors[id-1])
        unit.title=vehicleName(id)+' · '+title
        const check=checkbox(unit,'显示'+vehicleName(id)+' '+title,checked=>scope.toggle(id,checked))
        check.value=id
        const tag=document.createElement('span')
        const prefix=isGround(id)?'车':list.length===2?id%2?'正向 ':'反向 ':'机'
        tag.textContent=prefix+vehicleName(id).slice(-2)
        unit.append(tag)
        row.append(unit)
        return {id,check}
      })
      get('.layerRows').append(row)
      return {list,box,units}
    })
    for(const [item,tab] of tabs)tab.setAttribute('aria-pressed',String(item===group))
    update(false)
    if(panel.matches(':popover-open'))position(true)
  }
  function buildTabs() {
    get('.taskTabs').replaceChildren()
    get('.taskTabs').hidden=groups.length===1
    tabs=groups.map(item=>[item,button(get('.taskTabs'),item.name,()=>selectGroup(item))])
    selectGroup(groups.find(item=>members(item).includes(scope.selected))||groups[0])
  }
  function position(keepTop=false) {
    const r=anchor.getBoundingClientRect()
    const left=Math.min(r.left,innerWidth-panel.offsetWidth-8)
    const reserve=Math.min(innerHeight-16,Math.min(innerHeight*.44,392)+245)
    const y=keepTop?panel.offsetTop:r.bottom+reserve+16<=innerHeight?r.bottom+8:
      Math.max(8,Math.min(innerHeight-reserve-8,r.top-panel.offsetHeight-8))
    panel.style.left=Math.max(8,left)+'px'
    panel.style.top=Math.max(8,Math.min(y,innerHeight-panel.offsetHeight-8))+'px'
  }
  for(const b of anchors) {
    b.setAttribute('aria-controls',panel.id)
    b.setAttribute('aria-haspopup','dialog')
    b.onclick=()=>{
      if(panel.matches(':popover-open')) {panel.hidePopover();return}
      anchor=b
      const primary=activeIds()[0]??scope.selected
      selectGroup(groups.find(item=>members(item).includes(primary))||groups[0])
      panel.showPopover()
      position()
    }
  }
  window.addEventListener('resize',()=>{if(panel.matches(':popover-open'))position()})
  panel.ontoggle=()=>anchors.forEach(b=>b.setAttribute('aria-expanded',String(b===anchor && panel.matches(':popover-open'))))
  function update(notify=true) {
    const enabled=activeIds()
    const same=list=>list.length===enabled.length&&list.every(id=>scope.visible(id))
    const entry=groups.flatMap(g=>g.areas).find(a=>same(a[2]))
    const set=groups.find(g=>same(members(g)))
    const current=groups.flatMap(g=>g.areas).find(a=>a[2].includes(scope.selected))
    name=scope.mode==='custom'?(entry?.[0] || set?.title || (same(rescueIds)?'搜救空域':enabled.length+' 台')):
      scope.mode==='selected'?(current?.[0] || '跟随选中'):modes[scope.mode]
    for(const b of anchors){
      b.dataset.mode=scope.mode
      b.textContent='路线 · '+name
      b.title='巡检路线 · '+modes[scope.mode]+' · '+name+(enabled.length?' · '+enabled.map(vehicleName).join('、'):'')
    }
    for(const [key,b] of menu)b.setAttribute('aria-pressed',String(key===scope.mode))
    for(const {list,box,units} of rows){
      const n=list.filter(id=>scope.visible(id)).length
      box.checked=n===list.length
      box.indeterminate=n>0 && !box.checked
      for(const {id,check} of units)check.checked=scope.visible(id)
    }
    if(notify)redraw()
  }
  buildTabs()
  return {
    get mode(){return scope.mode},
    get name(){return name},
    visible:id=>scope.visible(id),
    setCount(count,mission='forest'){
      if(count===scope.ids.length && count>3)return
      const legacy={forest:['西北林区','东北林区','南部林区'],power:['南段输电线','中段输电线','北段输电线'],slide:['村北冲沟','进村道路','东侧出口']}
      scope.ids=ids.slice(0,count)
      if(!scope.ids.includes(scope.selected))scope.selected=1
      if(count<=3){
        groups=[{title:'录像中的巡检区域',name:'回放',areas:scope.ids.map(id=>[
          (legacy[mission]||legacy.forest)[id-1],vehicleName(id),[id]])}]
      }else groups=routeGroups.map(g=>({...g,areas:g.areas.map(([a,b,l])=>[a,b,l.filter(n=>n<=count)]).filter(a=>a[2].length)})).filter(g=>g.areas.length)
      scope.custom=null
      scope.mode='selected'
      buildTabs()
    },
    select(id){if(id!==scope.selected){scope.selected=id;update(false)}}
  }
}
