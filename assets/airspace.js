import * as T from './three.module.js'
import {height,waterLevel} from './terrain.js'
import {corridor,legs,lowerBound,nearest} from './corridor.js'

// One terrain-following airspace per search team. Only the perimeter has
// faces so the aircraft and the terrain stay visible from above and inside.
export function rescueBoundary(zone,stretch=1) {
  const {west,east,north,south,floor,ceiling}=zone
  const corners=[[west,north],[east,north],[east,south],[west,south]]
  const base=[],rim=[],sides=[],posts=[],group=new T.Group()
  for(const [i,[a,b]] of corners.entries()) {
    const [u,v]=corners[(i+1)%4]
    const steps=Math.ceil(Math.hypot(u-a,v-b)/25)
    for(let j=0;j<steps;j++) {
      const x=a+(u-a)*j/steps,z=b+(v-b)*j/steps
      const y=Math.max(height(x,z),waterLevel)
      base.push(new T.Vector3(x,(y+floor)*stretch,z))
      rim.push(new T.Vector3(x,(y+ceiling)*stretch,z))
      if(!j)posts.push(base.at(-1),rim.at(-1))
    }
  }
  base.push(base[0])
  rim.push(rim[0])
  for(let i=1;i<base.length;i++) sides.push(base[i-1],base[i],rim[i],rim[i],rim[i-1],base[i-1])
  const geometry=points=>new T.BufferGeometry().setFromPoints(points)
  const style={color:'#a0d1df',transparent:true,depthWrite:false}
  const map=stretch!==1
  const walls=new T.Mesh(geometry(sides),new T.MeshBasicMaterial({...style,side:T.DoubleSide,
    forceSinglePass:true,opacity:map?.13:.046}))
  const low=new T.Line(geometry(base),new T.LineDashedMaterial({...style,
    dashSize:map?53:22,gapSize:map?35:14,opacity:map?.8:.54}))
  low.computeLineDistances()
  const high=new T.Line(geometry(rim),new T.LineBasicMaterial({...style,opacity:map?.83:.6}))
  const vertical=new T.LineSegments(geometry(posts),new T.LineBasicMaterial({...style,opacity:.68}))
  group.add(walls,low,high,vertical)
  group.userData.zone=zone
  group.userData.dispose=()=>{
    for (const m of group.children) {m.geometry.dispose();m.material.dispose()}
    group.clear()
  }
  return group
}

// Triangulate the union of the capped legs once. Keeping only the outer contour avoids
// false internal walls where adjacent segments overlap at a bend or the base junction.
export function corridorMesh(route,home,color,stretch=1,transfer=null,limits=corridor,entry=0) {
  const path=legs(route,home,transfer)
  if(transfer && route[entry])path.at(-1).b=route[entry]
  const spacing=18, cells=new Set(), points=new Map()
  const span=Math.ceil(limits.halfWidth/spacing)+1
  const sides=[], faces=[], rails=[], axis=[], frames=[]
  const ground=(x,z)=>Math.max(height(x,z),waterLevel)
  const vertex=(x,z)=>{
    const g=ground(x,z)
    const lo=(g+lowerBound(x,z,home,limits))*stretch,hi=(g+limits.ceiling)*stretch
    return {x,z,lo,hi}
  }
  const line=(buffer,a,b)=>buffer.push(...a,...b)
  const bottom=a=>[a.x,a.lo,a.z], top=a=>[a.x,a.hi,a.z]
  const mid=(x,z)=>[x,(ground(x,z)+(limits.floor+limits.ceiling)*.5)*stretch,z]
  for(const {a,b} of path){
    const dx=b[0]-a[0], dz=b[1]-a[1], length=Math.hypot(dx,dz)
    const count=Math.max(1,Math.ceil(length/spacing))
    let last=mid(...a)
    for(let n=0;n<=count;n++) {
      const x=a[0]+n*dx/count,z=a[1]+n*dz/count
      const col=Math.floor(x/spacing),row=Math.floor(z/spacing)
      for(let i=col-span;i<=col+span;i++) for(let j=row-span;j<=row+span;j++)
        cells.add(i*4096+j)
      if(n) {
        const next=mid(x,z)
        line(axis,last,next)
        last=next
      }
      if(length && n%9===0) {
        // Gate outlines make both the permitted width and the vertical clearance visible.
        let previous
        for(let k=-4;k<=4;k++) {
          const factor=k*limits.halfWidth/(4*length)
          const point=vertex(x+dz*factor,z-dx*factor)
          if(Math.abs(k)===4) line(frames,bottom(point),top(point))
          if(previous) {
            line(frames,top(previous),top(point))
            line(frames,bottom(previous),bottom(point))
          }
          previous=point
        }
      }
    }
  }
  function sample(key){
    if(points.has(key)) return points.get(key)
    const col=Math.round(key/4096), row=key-4096*col
    const p=vertex(col*spacing,row*spacing)
    p.d=nearest(path,p.x,p.z).distance-limits.halfWidth
    points.set(key,p)
    return p
  }
  function triangle(a,b,c) {
    for(const y of ['lo','hi']) faces.push(a.x,a[y],a.z,b.x,b[y],b.z,c.x,c[y],c.z)
  }
  function clip(a,b,c) {
    if(a.d>0&&b.d>0&&c.d>0) return
    if(a.d<=0&&b.d<=0&&c.d<=0) return triangle(a,b,c)
    const polygon=[],rim=[]
    let p=c
    for(const q of [a,b,c]) {
      if((q.d<=0)!==(p.d<=0)) {
        const t=p.d/(p.d-q.d)
        const hit=vertex(p.x+t*(q.x-p.x),p.z+t*(q.z-p.z))
        polygon.push(hit)
        rim.push(hit)
      }
      if(q.d<=0) polygon.push(q)
      p=q
    }
    for(let i=2;i<polygon.length;i++) triangle(polygon[0],polygon[i-1],polygon[i])
    if(rim.length!==2) return
    const [u,v]=rim
    line(rails,bottom(u),bottom(v))
    line(rails,top(u),top(v))
    sides.push(...bottom(u),...bottom(v),...top(v),...top(v),...top(u),...bottom(u))
  }
  for(const key of cells) {
    const a=sample(key),b=sample(key+4096),c=sample(key+1),d=sample(key+4097)
    clip(a,b,c)
    clip(b,c,d)
  }
  const group=new T.Group()
  function layer(buffer,solid,opacity) {
    const geometry=new T.BufferGeometry()
    geometry.setAttribute('position',new T.Float32BufferAttribute(buffer,3))
    const opts={color,transparent:true,opacity,depthWrite:false}
    const object=solid ? new T.Mesh(geometry,new T.MeshBasicMaterial({...opts,side:T.DoubleSide,forceSinglePass:true}))
                       : new T.LineSegments(geometry,new T.LineBasicMaterial(opts))
    object.renderOrder=group.children.length+2
    object.userData.strength=opacity
    group.add(object)
  }
  const map=stretch!==1
  layer(faces,true,map ? .11 : .025)
  layer(sides,true,map ? .27 : .075)
  layer(frames,false,map ? .36 : .31)
  layer(rails,false,map ? .86 : .66)
  layer(axis,false,map ? .94 : .74)
  group.userData.highlight=active=>{
    for (const layer of group.children) layer.material.opacity=layer.userData.strength*(active?1:.48)
  }
  group.userData.dispose=()=>{
    for (const layer of group.children) {layer.geometry.dispose();layer.material.dispose()}
    group.clear()
  }
  return group
}
