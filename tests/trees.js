// Run on the flight HTTP origin with a fresh module cache. The test uses the production
// instanced shader and texture. A fixed orthographic camera distance isolates elevation.
(async () => {
  const T=await import('/assets/three.module.js')
  const {canopyMaterial}=await import('/machine1/landscape.js?tree-check='+Date.now())
  const shader=canopyMaterial({
    wind:{value:new T.Vector2()},clock:{value:0},daylight:{value:1},
    air:{value:new T.Color()},density:{value:0}
  })
  const start=performance.now()
  while(!shader.uniforms.atlas.value.image?.complete) {
    if(performance.now()-start>6000) throw Error('tree atlas timeout')
    await new Promise(resolve=>requestAnimationFrame(resolve))
  }
  const size=224, count=10, resolution=size*count
  const gl=new T.WebGLRenderer({alpha:true,antialias:false})
  gl.setSize(resolution,size,false)
  gl.setClearColor(0,0)
  const scene=new T.Scene(), camera=new T.OrthographicCamera(-12*count,12*count,12,-12,.1,500)
  const quad=new T.PlaneGeometry(), geo=new T.InstancedBufferGeometry()
  geo.index=quad.index
  for (const key of ['position','uv']) geo.setAttribute(key,quad.attributes[key])
  const xs=Array.from({length:count},(_,i)=>24*(i-(count-1)/2))
  function attr(name,values,count){
    geo.setAttribute(name,new T.InstancedBufferAttribute(new Float32Array(values),count))
  }
  attr('tree',xs.flatMap(x=>[x,0,0,20]),4)
  attr('tint',xs.flatMap(()=>[1,1,1]),3)
  attr('kind',xs.map((_,i)=>i),1)
  attr('inChannel',xs.map(()=>0),1)
  geo.instanceCount=count
  const stand=new T.Mesh(geo,shader)
  stand.frustumCulled=false
  scene.add(stand)
  const ctx=gl.getContext(), data=new Uint8Array(resolution*size*4)
  function frame(up){
    camera.position.set(0,10+up*400,400*Math.sqrt(1-up*up))
    camera.lookAt(0,10,0)
    gl.render(scene,camera)
    ctx.readPixels(0,0,resolution,size,ctx.RGBA,ctx.UNSIGNED_BYTE,data)
    return xs.map((x,i)=>{
      let low=size,high=-1,count=0,sum=0
      for(let y=0;y<size;y++){
        let n=0
        for(let k=0;k<size;k++) if(data[4*(y*resolution+i*size+k)+3]>128)n++
        if(n>=2){low=Math.min(low,y);high=y;count+=n;sum+=n*y}
      }
      if(!count)throw Error('empty tree '+i)
      return [high-low+1,+((sum/count).toFixed(2))]
    })
  }
  const stats=[]
  try {
    for(const cut of [Math.sin(Math.PI/8),Math.SQRT1_2,Math.sin(3*Math.PI/8)]){
      const before=[],after=[]
      for(let i=0;i<count;i++){
        const offset=xs[i]/400
        const f=t=>(cut+t)*Math.sqrt(1+offset*offset)
        before.push(frame(f(-.0005))[i])
        after.push(frame(f(.0005))[i])
      }
      stats.push({cut,before,after,jump:before.map(([h],i)=>Math.abs(h-after[i][0]))})
    }
    let last=null,maxStep=xs.map(()=>0),maxMassShift=xs.map(()=>0),maxAt=xs.map(()=>0)
    for(let k=0;k<=198;k++) {
      const sample=frame(k*.005)
      if(last)sample.forEach(([h,y],i)=>{
        const delta=Math.abs(last[i][0]-h)
        if(delta>maxStep[i]){maxStep[i]=delta;maxAt[i]=k*.005}
        maxMassShift[i]=Math.max(maxMassShift[i],+Math.abs(y-last[i][1]).toFixed(2))
      })
      last=sample
    }
    // A nearby fly-by with a pinhole camera, 0.75 m between samples (45 m/s at 60 Hz).
    // Sweep past each elevation transition without changing the physical tree height.
    const lens=new T.PerspectiveCamera(48,1,.15,1000)
    gl.setSize(size,size,false)
    geo.instanceCount=1
    geo.attributes.tree.setX(0,0)
    geo.attributes.tree.needsUpdate=true
    const flyBy=[]
    for(let species=0;species<count;species++) {
      geo.attributes.kind.setX(0,species)
      geo.attributes.kind.needsUpdate=true
      let previous=null,worst=0,zAt=0
      for(let z=195;z>=5;z-=.75) {
        lens.position.set(0,67,z)
        lens.lookAt(0,10,0)
        gl.render(scene,lens)
        ctx.readPixels(0,0,size,size,ctx.RGBA,ctx.UNSIGNED_BYTE,data)
        let min=size,max=-1
        for(let y=0;y<size;y++) {
          let n=0
          for(let x=0;x<size;x++) if(data[(y*size+x)*4+3]>128)n++
          if(n>=1){min=Math.min(min,y); max=y}
        }
        if(max===-1)throw Error('tree disappeared in fly-by')
        const h=max-min+1
        if(previous!==null && Math.abs(h-previous)>worst) {
          worst=Math.abs(h-previous)
          zAt=z
        }
        previous=h
      }
      flyBy.push({species,worst_step_px:worst,z:zAt})
    }
    const passed=Math.max(...maxStep)<=6 && flyBy.every(m=>m.worst_step_px<=6)
    return {size,tree_height_m:20,stats,maxStep,maxAt,maxMassShift,flyBy,passed}
  } finally {
    quad.dispose();geo.dispose();shader.uniforms.atlas.value.dispose();shader.dispose();gl.dispose();gl.forceContextLoss()
  }
})()
