import {height,waterDistance,waterLevel,lakes,gridYard,world,surfaceHeight as ground,riverX,riverWidth} from '../../assets/terrain.js'
import fs from 'node:fs'
import * as T from '../../assets/three.module.js'

// Geometry outside the navigable square is only a backdrop. Match the exact
// boundary samples to avoid a crack. Ridged noise is continuous across tiles.
const sat=x=>Math.min(1,Math.max(0,x))
const smooth=t=>sat(t)**2*(3-2*sat(t))
function hash(x,y){
 let a=Math.imul(x,1664525)^Math.imul(y,1013904223)
 a=Math.imul(a^(a>>>16),0x45d9f3b)
 return ((a^(a>>>16))>>>0)/4294967296
}
const mix=(x,y,t)=>x+(y-x)*t
function noise(x,z,span){
 const i=Math.floor(x/span),j=Math.floor(z/span),u=smooth(x/span-i),v=smooth(z/span-j)
 return mix(mix(hash(i,j),hash(i+1,j),u),mix(hash(i,j+1),hash(i+1,j+1),u),v)
}
function relief(x,z){
 const r=Math.max(Math.abs(x),Math.abs(z))-3000
 const edge=height(Math.min(3000,Math.max(-3000,x)),Math.min(3000,Math.max(-3000,z)))
 let y=0
 const X=x+410*noise(x,z,1050),Z=z+490*noise(x+1000,z,1220)
 for(let s=1750;s>24;s/=2)y+=s*.51*(1-Math.abs(2*noise(X,Z,s)-1))**2.5
 return mix(edge,75+y*(.235+smooth(r/4800)*.36)+.039*r,smooth(r/1550))
}
export function landscape({save,instances,place,clear,rand,library}){
 const extras={}
 function saveExtra(name,mat,v,t){save(name,{v,t});extras[name]=mat}
 for(let side=0;side<4;side++){
  const v=[],t=[],n=400,rows=98
  for(let j=0;j<=rows;j++){
   const r=3000+6200*(j/rows)**1.43
   for(let i=0;i<=n;i++){
    const a=(i/n*2-1)*r
    const [x,z]=[[a,-r],[r,a],[-a,r],[-r,-a]][side]
    const h=relief(x,z)
    const snow=smooth((h+noise(x,z,285)*160-974)/205)
    const k=v.push([x,z,h,.08+.29*noise(x,z,430),snow,.14,x/48,z/48])-1
    if(i&&j)t.push([k-n-2,k-n-1,k-1],[k-n-1,k,k-1])
   }
  }
  saveExtra('Ridgeline'+side,'Ridge',v,t)
 }
 // Texture cards include an overhead crown, so they also read as forest in nadir views.
 const kinds=[0,1,2,6,7,8,9]
 for(const id of kinds){
  const v=[],t=[],lo=id*.1+.001,hi=lo+.098
  for(let k=0;k<3;k++){
   const angle=Math.PI*k/3,dx=.405*Math.cos(angle),dz=.405*Math.sin(angle),i=v.length
   for(const [s,h,u,w] of [[-1,-.08,lo,.199],[1,-.08,hi,.199],[1,1.04,hi,.001],[-1,1.04,lo,.001]])
    v.push([dx*s,dz*s,h,.83,.94,.87,u,w])
   t.push([i,i+2,i+1],[i,i+3,i+2])
  }
  const i=v.length
  for(const [a,b,u,w] of [[-1,-1,lo,.801],[1,-1,hi,.801],[1,1,hi,.999],[-1,1,lo,.999]])
   v.push([a*.395,b*.54,.69,.8,.91,.87,u,w])
  t.push([i,i+2,i+1],[i,i+3,i+2])
  const key='Grove'+id
  save(key,{v,t});library[key]='Grove'
 }
 for(let i=0;i<9800;i++){
  const cx=rand()*6040-3020,cz=rand()*6040-3020
  const p=noise(cx,cz,280)*.6+noise(cx,cz,95)*.4
  if(p<.34||ground(cx,cz)>585)continue
  const kind=kinds[Math.floor(rand()*kinds.length)],radius=24+rand()*53
  for(let k=0;k<Math.floor(9+28*smooth((p-.34)/.44));k++){
   const a=rand()*Math.PI*2,r=radius*Math.sqrt(rand())
   const x=cx+Math.cos(a)*r,z=cz+Math.sin(a)*r,h=ground(x,z)
   if(clear(x,z)||waterDistance(x,z)<4||h<2||Math.abs(x)>3000||Math.abs(z)>3000||Math.hypot(x-168,z-516)<76)continue
   const H=(9+rand()*12)*(1.12-.43*smooth((h-270)/300))
   const species=rand()<.72?kind:kinds[Math.floor(rand()*kinds.length)]
   place('Grove'+species,x,z,h-.48,rand()*360,H*(.84+rand()*.36),H)
  }
 }
 // Shore depth and local shoreline occlusion are encoded into the water mesh.
 // Keep the water below land, limiting geometry to tiles that touch a bank.
 for(let tile=0;tile<6;tile++){
  const v=[],t=[],ids=new Map()
  function vertex(x,z){
   const key=(x+3100)*7000+z+3100
   if(ids.has(key))return ids.get(key)
   const d=-waterDistance(x,z)
   const k=v.push([x,z,waterLevel,smooth(d/34),smooth(d/7),.26+.65*noise(x,z,53),x/12,z/12])-1
   ids.set(key,k);return k
  }
  for(let z=tile*1000-3000;z<(tile+1)*1000-3000;z+=5){
   const spans=[[riverX(z)-riverWidth(z)-30,riverX(z)+riverWidth(z)+30]]
   if(Math.abs(z-lakes[0].z)<250)spans.push([600,1200])
   for(const [a,b] of spans)for(let x=Math.floor(a/5)*5;x<b;x+=5){
    if(waterDistance(x,z)>22)continue
    const A=vertex(x,z),B=vertex(x+5,z),C=vertex(x+5,z+5),D=vertex(x,z+5)
    t.push([A,C,B],[A,D,C])
   }
  }
  saveExtra('AlpineWater'+tile,'AlpineWater',v,t)
 }
 // Substation busbars, gantries, insulators, fence and finned transformer banks.
 const v=[],t=[]
 function shape(g,x,z,h,c){
  const a=g.attributes.position,i0=v.length
  for(let i=0;i<a.count;i++)v.push([x+a.getX(i),z+a.getY(i),h+a.getZ(i),...c,g.attributes.uv.getX(i),g.attributes.uv.getY(i)])
  for(let i=0;i<g.index.count;i+=3)t.push([0,2,1].map(j=>i0+g.index.getX(i+j)))
 }
 const [gx,gz]=gridYard,gh=ground(gx,gz)
 const steel=[.135,.17,.19],glass=[.038,.115,.11],light=[.43,.46,.43],rust=[.46,.17,.047]
 const box=(x,z,h,w,d,y,c)=>shape(new T.BoxGeometry(w,d,y),gx+x,gz+z,gh+h,c)
 const beam=(x,z,h,X,Z,H,r,c)=>{
  const a=new T.Vector3(X-x,Z-z,H-h),g=new T.CylinderGeometry(r,r,a.length(),6,1,true)
  g.applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0,1,0),a.normalize()))
  shape(g,gx+(x+X)/2,gz+(z+Z)/2,gh+(h+H)/2,c)
 }
 for(const z of [-18,-6,6,18]){
  for(const x of [-28,-11,11,28]){
   for(const s of [-1,1])beam(x+s*.65,z,0,x+s*.22,z,11,.16,steel)
   for(let i=0;i<9;i++)beam(x-.5,z,i+1,x+.5,z,i+2,.065,light)
  }
  box(0,z,11,57,.44,.44,steel)
  for(const x of [-24,-21,-18,-5,-2,1,16,19,22]){
   for(let k=0;k<5;k++)box(x,z,10.6-k*.21,.48,.48,.125,glass)
   if(z<18)beam(x,z,9.5,x,z+12,9.5,.048,steel)
  }
 }
 for(let i=-2;i<=2;i++)for(let j=-1;j<=1;j++){
  const x=i*11,z=j*13
  box(x,z,4.1,6.42,4.38,.22,steel)
  for(const s of [-1,1]){
   for(let k=-6;k<=6;k++)box(x+k*.42,z+s*2.15,2.1,.12,.58,3.55,steel)
   box(x,z+s*2.47,3.55,5.75,.15,.15,light)
   box(x,z+s*2.47,.65,5.75,.15,.15,light)
  }
  for(let k=-1;k<=1;k++){
   for(let q=0;q<5;q++)box(x+k*1.8,z,4.6+q*.27,.62,.62,.13,glass)
   beam(x+k*1.8,z,6,x+k*1.8,z,6.5,.11,rust)
  }
 }
 for(let i=-15;i<=15;i++)for(const s of [-1,1]){
  box(i*2,s*23,1.6,.1,.1,3.1,steel)
  if(i<15)for(const h of [.48,1.7,3.06])box(i*2+1,s*23,h,2,.07,.07,steel)
 }
 saveExtra('YardEquipment','Metalwork',v,t)
 // Lodges share the same modular window pattern. Place frame geometry in local coordinates.
 const detail={v:[],t:[]}
 function trim(x,z,y,w,d,h,c){
  const g=new T.BoxGeometry(w,d,h),a=g.attributes.position,off=detail.v.length
  for(let i=0;i<a.count;i++)detail.v.push([x+a.getX(i),z+a.getY(i),y+a.getZ(i),...c,g.attributes.uv.getX(i),g.attributes.uv.getY(i)])
  for(let i=0;i<g.index.count;i+=3)detail.t.push([0,2,1].map(j=>off+g.index.getX(i+j)))
 }
 for(let side of [-1,1]){
  const frame=[.53,.48,.38],wood=[.104,.061,.033]
  for(const x of [-4,-2,2,4]){
   for(const dx of [-.65,0,.65])trim(x+dx,side*3.602,1.82,.064,.086,1.43,frame)
   for(const y of [1.12,2.0,2.52])trim(x,side*3.609,y,1.36,.091,.064,frame)
   trim(x,side*3.66,1.085,1.52,.32,.09,wood)
   trim(x,side*3.582,1.82,1.22,.02,1.31,[.07,.15,.2])
  }
  trim(0,side*3.99,2.9,11.38,.13,.14,wood)
  trim(0,side*3.53,.41,10.06,.12,.43,[.19,.18,.16])
  for(let x=-5;x<=5;x+=1)trim(x,side*3.77,2.82,.105,.76,.16,wood)
  for(const x of [-4.94,4.94])trim(x,side*3.59,1.56,.14,.18,2.92,wood)
 }
 trim(0,3.98,2.71,2.32,1.04,.12,[.079,.12,.14])
 for(const x of [-1.04,1.04])trim(x,4.36,1.4,.109,.109,2.62,[.16,.085,.044])
 trim(0,4.4,.15,2.6,.94,.29,[.32,.292,.257])
 save('LodgeJoinery',detail);library.LodgeJoinery='Metalwork'
 const homes=JSON.parse(fs.readFileSync(new URL('../BuildData/scene.json',import.meta.url))).buildings
 for(const [x,z,h,yaw] of homes)place('LodgeJoinery',x,z,h,yaw,1)
 // In flight the rotor sweeps an annulus. Vertex red stores radial coverage.
 const disc={v:[],t:[]},steps=48
 const rings=[[.025,.85],[.115,.58],[.25,.25],[.52,.118],[.91,.068],[.945,.118],[.977,.135],[1.018,.034]]
 for(const [j,[radius,coverage]] of rings.entries())for(let i=0;i<steps;i++){
  const a=i/steps*Math.PI*2,k=j*steps+i,b=j*steps+(i+1)%steps
  disc.v.push([radius*Math.cos(a),radius*Math.sin(a),0,coverage,j>=5?.65:0,0,i/steps,radius])
  if(j)disc.t.push([k-steps,b,k],[k-steps,b-steps,b])
 }
 save('RotorSweep',disc)
 // Extra fittings on the gables, gutters and apron. Keep the pad approaches clear.
 detail.v=[];detail.t=[]
 for(const side of [-1,1]){
  const frame=[.59,.55,.44],wood=[.12,.08,.045]
  for(const z of [-1.7,1.7]){
   trim(side*5.055,z,1.82,.024,1.43,1.34,[.08,.16,.22])
   for(const dz of [-.748,0,.748])trim(side*5.087,z+dz,1.82,.078,.073,1.47,frame)
   for(const h of [1.12,2,2.52])trim(side*5.087,z,h,.08,1.56,.071,frame)
   trim(side*5.15,z,1.07,.35,1.65,.094,wood)
   for(const dz of [-.89,.89])trim(side*5.08,z+dz,1.82,.086,.2,1.43,wood)
  }
  trim(side*5.035,0,.4,.15,7.07,.43,[.23,.22,.21])
  for(let i=0;i<6;i++)trim(side*5.044,0,3.54+i*.099,.086,.76,.063,steel)
  trim(0,side*4.12,2.86,11.44,.14,.12,steel)
  trim(side*4.79,side*3.69,1.43,.107,.107,2.86,steel)
 }
 save('GableTrim',detail);library.GableTrim='Metalwork'
 for(const [x,z,h,yaw] of homes)place('GableTrim',x,z,h,yaw,1)
 v.length=0;t.length=0
 const equipment=(x,z,h,w,d,y,c)=>shape(new T.BoxGeometry(w,d,y),x,z,h,c)
 for(const {x,z,size:[w,d],pads} of world.stations){
  const h=ground(x,z)
  for(const side of [-1,1]){
   const X=x+side*(w/2-.6)
   equipment(X,z,h+.111,.09,d-1,.014,[.83,.56,.11])
   for(let j=0;j<d-1;j+=2){
    equipment(X-side*.22,z-d/2+1+j,h+.121,.32,.72,.021,[.8,.57,.17])
   }
   for(const dz of [-1,1]){
    const Z=z+dz*(d/2-1.42)
    equipment(X-side*.8,Z,h+.39,.26,.26,.57,steel)
    equipment(X-side*.8,Z,h+.74,.29,.29,.17,[.9,.38,.04])
   }
  }
  for(const {point:[px,pz]} of pads){
   for(const sx of [-1,1])for(const sz of [-1,1]){
    equipment(px+sx*3.63,pz+sz*3.43,h+.165,.075,.55,.02,light)
    equipment(px+sx*3.39,pz+sz*3.68,h+.165,.55,.075,.02,light)
   }
  }
  const front=z-d/2
  equipment(x,front-3.1,h+.042,2.1,6.45,.099,[.29,.29,.26])
  for(let j=0;j<7;j++)equipment(x,front-1-j*.79,h+.1,2.1,.022,.014,steel)
  for(const side of [-1,1])for(let i=0;i<10;i++){
   const X=x+side*(2.5+i*1.65)
   equipment(X,front-3.1,h+.035,1.58,1.23,.081,[.32,.32,.3])
  }
 }
 saveExtra('ApronFurniture','Metalwork',v,t)
 return extras
}
