// Split only at the boundaries of the existing grid, leaving the map and video
// elements mounted during a drag so that their interaction state is retained.
function panels(id, columns, row) {
  const root=document.getElementById(id)
  const overview=id==='overview'
  const key='patrol.layout.'+id
  const media=matchMedia('(min-width:961px)')
  let saved={}
  try { saved=JSON.parse(localStorage.getItem(key))||{} } catch {}
  const handles=[]
  function apply() {
    if(!media.matches || !root.clientWidth) return
    const w=root.clientWidth, h=root.clientHeight
    const gap=parseFloat(getComputedStyle(root).gap)
    const header=overview?0:root.querySelector('.clusterTotals').offsetHeight+gap
    const free=w-4*gap-Math.min(480,w*.47)
    const leftMin=overview?270:w<=1110?195:215,rightMin=w<=1110?198:220
    const area=h-header-3*gap
    const bottomMax=area-(overview?Math.min(340,h*.47):278)
    let left=leftMin
    for(const {name,vertical,pane,bar} of handles){
      const dim=vertical?w:h
      const rightSpace=w-left-3*gap
      const min={left:leftMin,right:rightMin,bottom:overview?140:95,feed:134,preview:223}[name]
      const max=Math.max(min,Math.floor({
        left:overview?Math.min(w*.45,w-3*gap-664):Math.min(w*.34,free-rightMin),
        right:Math.min(w*.38,free-left),
        bottom:bottomMax,
        feed:area-284,
        preview:Math.min(rightSpace*.48,rightSpace-475)
      }[name]))
      const custom=Number.isFinite(saved[name])
      const prop='--'+name
      const n=custom?Math.round(saved[name]*dim):null
      if(!custom) root.style.removeProperty(prop)
      const value=Math.max(min,Math.min(max,n??(vertical?pane.offsetWidth:pane.offsetHeight)))
      if(custom || value!==(vertical?pane.offsetWidth:pane.offsetHeight))root.style.setProperty(prop,value+'px')
      if(name==='left') left=value
      bar.setAttribute('aria-valuemin',Math.ceil(min))
      bar.setAttribute('aria-valuemax',max)
      bar.setAttribute('aria-valuenow',Math.round(value))
    }
  }
  function save(){
    try { localStorage.setItem(key,JSON.stringify(saved)) } catch {}
  }
  function splitter(name,selector,label,vertical,sign) {
    const pane=root.querySelector(selector)
    if(!pane) return
    const bar=document.createElement('div')
    bar.className='splitHandle'
    bar.dataset.pane=name
    bar.tabIndex=0
    bar.title='拖动调整'+label+'，双击恢复默认大小'
    bar.setAttribute('role','separator')
    bar.setAttribute('aria-label','调整'+label)
    bar.setAttribute('aria-orientation',vertical?'vertical':'horizontal')
    pane.parentNode.append(bar)
    handles.push({name,vertical,pane,bar})
    const axis=vertical?'clientX':'clientY'
    const size=()=>vertical?pane.offsetWidth:pane.offsetHeight
    const move=px=>{
      saved[name]=px/(vertical?root.clientWidth:root.clientHeight)
      apply()
    }
    function reset(){delete saved[name];apply();save()}
    let drag
    bar.ondblclick=reset
    bar.onpointerdown=e=>{
      if(e.button!==0) return
      bar.setPointerCapture(e.pointerId)
      bar.setAttribute('data-active','')
      document.body.classList.add('resizing')
      document.body.style.setProperty('--drag-cursor',vertical?'col-resize':'row-resize')
      drag={start:e[axis],size:size()}
    }
    bar.onpointermove=e=>{
      if(drag && bar.hasPointerCapture(e.pointerId)) move(drag.size+sign*(e[axis]-drag.start))
    }
    bar.onlostpointercapture=()=>{
      drag=null
      bar.removeAttribute('data-active')
      document.body.classList.remove('resizing')
      document.body.style.removeProperty('--drag-cursor')
      saved[name]=size()/(vertical?root.clientWidth:root.clientHeight)
      save()
    }
    bar.onkeydown=e=>{
      const change=vertical?{ArrowLeft:-1,ArrowRight:1}:{ArrowUp:-1,ArrowDown:1}
      if(e.key==='Home')reset()
      else if(change[e.key]){
        move(size()+sign*change[e.key]*(e.shiftKey?50:16))
        save()
      }else return
      e.preventDefault()
      e.stopPropagation()
    }
  }
  splitter('left',...columns[0],true,1)
  if(!overview) splitter('right',...columns[1],true,-1)
  splitter('bottom',...row,false,-1)
  if(overview) {
    splitter('feed','.streams','空地视频高度',false,-1)
    splitter('preview','.visionMain','视觉研判与历史宽度',true,1)
  }
  new ResizeObserver(apply).observe(root)
  new MutationObserver(apply).observe(root,{attributes:true,attributeFilter:['hidden','class']})
  if(!overview)new ResizeObserver(apply).observe(root.querySelector('.clusterTotals'))
  apply()
}
panels('overview',[['.equipment','设备与视频宽度']],['.events','研判历史高度'])
panels('cluster',[['.simControls','调度控制宽度'],['.simMetrics','实时指标宽度']],['.journal','调度日志高度'])
