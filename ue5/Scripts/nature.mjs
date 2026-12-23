import {landscape} from './landscape.mjs'
import fs from 'node:fs'
import {fileURLToPath} from 'node:url'
import * as T from '../../assets/three.module.js'
import {GLTFLoader} from '../../assets/GLTFLoader.js'
import {world,lakes,riverX,riverWidth,surfaceHeight as ground,waterDistance,roadX,towerX,clearing,villages,gridYard,laneX} from '../../assets/terrain.js'
const out=fileURLToPath(new URL('../BuildData/',import.meta.url))
const read=n=>JSON.parse(fs.readFileSync(out+n+'.json'))
const save=(n,v)=>fs.writeFileSync(out+n+'.json',JSON.stringify(v,(_,x)=>typeof x==='number'?Math.round(x*1e5)/1e5:x))
let seed=783257
const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296)
const library={},instances={}
function mesh(o,name,mat,center=false){
 const p=o.geometry.attributes.position,uv=o.geometry.attributes.uv,idx=o.geometry.index
 const v=[],t=[],box=new T.Box3()
 for(let i=0;i<p.count;i++){
  const a=new T.Vector3().fromBufferAttribute(p,i).applyMatrix4(o.matrixWorld)
  box.expandByPoint(a)
  v.push([a.x,a.z,a.y,1,1,1,uv.getX(i),uv.getY(i)])
 }
 if(center)for(const a of v){
  a[0]-=(box.min.x+box.max.x)/2;a[1]-=(box.min.z+box.max.z)/2;a[2]-=box.min.y
 }
 for(let i=0;i<(idx?.count??p.count);i+=3)t.push([0,1,2].map(j=>idx?idx.getX(i+j):i+j))
 save(name,{v,t});library[name]=mat
 console.log(name,v.length,t.length,box.getSize(new T.Vector3()).toArray().map(x=>x.toFixed(2)))
}
globalThis.ProgressEvent??=class extends Event {}
const loader=new GLTFLoader()
for(const n of ['rock_moss_set_01','grass_medium_02','fern_02','rock_face_01','boulder_01','concrete_road_barrier','power_box_01','portable_generator']){
 const doc=JSON.parse(fs.readFileSync(out+'Haven/'+n+'.gltf'))
 doc.buffers[0].uri='data:application/octet-stream;base64,'+fs.readFileSync(out+'Haven/'+n+'.bin').toString('base64')
 delete doc.materials;delete doc.textures;delete doc.images
 for(const m of doc.meshes)for(const p of m.primitives)delete p.material
 const {scene}=await loader.parseAsync(JSON.stringify(doc),'')
 scene.updateMatrixWorld(true)
 const choices={rock_moss_set_01:[0,2,3],fern_02:[2,3],grass_medium_02:[0,2],rock_face_01:[0],boulder_01:[0]}
 if(!choices[n]){
  // Keep the relative offsets of cabinet doors and instrument switches.
  const box=new T.Box3().setFromObject(scene),center=box.getCenter(new T.Vector3())
  const merged={v:[],t:[]}
  scene.traverse(o=>{
   if(!o.isMesh)return
   const g=o.geometry,p=g.attributes.position,uv=g.attributes.uv,idx=g.index,offset=merged.v.length
   for(let i=0;i<p.count;i++){
    const a=new T.Vector3().fromBufferAttribute(p,i).applyMatrix4(o.matrixWorld)
    merged.v.push([a.x-center.x,a.z-center.z,a.y-box.min.y,1,1,1,uv.getX(i),uv.getY(i)])
   }
   for(let i=0;i<(idx?.count??p.count);i+=3)merged.t.push([0,1,2].map(j=>offset+(idx?idx.getX(i+j):i+j)))
  })
  library[n]=n;save(n,merged)
 }else for(const i of choices[n])mesh(scene.children[i],n+'_'+i,n,true)
}
const buf=fs.readFileSync(new URL('../../assets/nature/trees/linxun-forest.glb',import.meta.url))
const {scene}=await loader.parseAsync(buf.buffer.slice(buf.byteOffset,buf.byteOffset+buf.length),'')
scene.updateMatrixWorld(true)
for(const group of scene.children){
 const [,id,mat]=/^T(\d+)_(\w+)$/.exec(group.name)
 if([2,4,8].includes(+id))mesh(group.children[0],group.name,mat)
}
const place=(key,x,y,z,yaw,s,h=s)=>{(instances[key]??=[]).push([x,y,z,yaw,s,h])}
const clear=(x,z)=>Math.abs(x-roadX(z))<7||clearing(x,z)||Math.abs(x-towerX(z))<13||Math.hypot(x-168,z-516)<52||villages.some(v=>Math.hypot(x-v.x,z-v.z)<v.r)||Math.abs(x-gridYard[0])<34&&Math.abs(z-gridYard[1])<26||z>=1010&&z<=1810&&Math.abs(x-laneX(z))<6
const moss=[0,2,3]
const conifers=[0,1,2,6,7,8]
const forest=Object.fromEntries(conifers.map(k=>[k,[]]))
for(let i=0;i<6;i++)for(let j=0;j<6;j++){
 const {v}=read('Forest_'+i+j)
 for(let k=0;k<v.length;k+=12){
  const x=(v[k][0]+v[k+1][0])/2,z=(v[k][1]+v[k+1][1])/2
  const H=(v[k+2][2]-v[k][2])/1.12,h=ground(x,z)
  const species=Math.floor(v[k][6]*10)
  const id=conifers.includes(species)?species:conifers[(k/12+i*7+j)%6]
  forest[id].push([x,z,h-.36,(x*137.5+z*13.8)%360,H*1.08,H])
  const core=Math.hypot(x-168,z-516)<220||Math.hypot(x-367,z-329)<150
  if(core||rand()<.13){
   const kind=H<11?4:rand()<.56?2:8
   place('Tree'+kind,x,z,h-.48,rand()*360,H*(1.02+rand()*.28),H*1.04)
  }
  if(rand()<.048||core&&rand()<.34){
   const s=.45+rand()*1.8
   place('rock_moss_set_01_'+moss[k/12%3],x+2,z,ground(x+2,z)-.23*s,rand()*360,s)
  }
  if(core||rand()<.06)for(let a=0;a<3;a++){
   const X=x+rand()*8-4,Z=z+rand()*8-4
   place('fern_02_'+(2+a%2),X,Z,ground(X,Z)-.035,rand()*360,1.3+rand()*1.75)
  }
 }
}
for(let i=0;i<22500;i++){
 const a=rand()*Math.PI*2,r=25+rand()*143
 const x=168+Math.cos(a)*r,z=516+Math.sin(a)*r
 if(Math.abs(x-168)<25&&Math.abs(z-516)<16||Math.abs(x-roadX(z))<5.4||Math.hypot(x-168,z-494)<8)continue
 if(Math.sin(x*.29)+Math.cos(z*.32)+rand()*.85<.12)continue
 place('grass_medium_02_'+(i%2*2),x,z,ground(x,z)-.025,rand()*360,1.2+rand()*2.9)
}
for(let i=0;i<13000;i++){
 const x=rand()*5900-2950,z=rand()*5900-2950,h=ground(x,z),dx=ground(x+6,z)-ground(x-6,z),dz=ground(x,z+6)-ground(x,z-6)
 if(clear(x,z)||waterDistance(x,z)<4)continue
 const slope=Math.hypot(dx,dz)/12
 if(slope>.5&&rand()<.4){
  const s=1.6+rand()*5.4
  place('rock_face_01_0',x,z,h-s*1.23,Math.atan2(-dz,-dx)*180/Math.PI-90,s,s*(.62+rand()*.46))
 }else if(slope>.22&&rand()<.18){
  const s=1.1+rand()*4.1
  place('boulder_01_0',x,z,h-s*.38,rand()*360,s)
 }
}
for(let i=0;i<1750;i++){
 const z=rand()*6000-3000
 let x=riverX(z)
 x+=(rand()>.5?1:-1)*(riverWidth(z)+rand()*8-3)
 if(!clear(x,z))place('rock_moss_set_01_'+moss[i%3],x,z,ground(x,z)-.38,rand()*360,.5+rand()*1.9)
}
for(const [cx,cz] of lakes[0].shore)for(let i=0;i<6;i++){
 const x=cx+rand()*12-6,z=cz+rand()*12-6,s=.4+rand()*2.2
 place('rock_moss_set_01_'+moss[i%3],x,z,ground(x,z)-.35*s,rand()*360,s)
}
// Clustered outcrops along the broken ridge east of the lake.
for(let i=0;i<85;i++){
 const z=215+rand()*390,x=875+Math.sin(z/65)*42+rand()*45
 const h=ground(x,z),s=2+rand()*4
 if(!clear(x,z)&&waterDistance(x,z)>15)place('rock_face_01_0',x,z,h-s*1.1,70+rand()*38,s,s*.8)
}
for(const {x,z,size:[w,d]} of world.stations){
 const h=ground(x,z)
 for(const side of [-1,1]){
  for(let i=0;i<5;i++){
   const X=x+side*(w*.5-2.8-i*1.94),Z=z-d*.5-1.6
   if(Math.abs(X-x)>5)place('concrete_road_barrier',X,Z,h-.08,0,1.14)
  }
  place('portable_generator',x+side*(w*.5-2),z-d*.5+1,h+.1,side*90,1.55)
  place('power_box_01',x+side*5.9,z-d*.5-6,h,side*90,3.8)
 }
}
for(const side of [-1,1])for(let i=-12;i<=12;i++){
 const x=gridYard[0]+i*2.35,z=gridYard[1]+side*22.4
 if(Math.abs(i)>1)place('concrete_road_barrier',x,z,ground(x,z)+.1,0,1.48)
}
const extras=landscape({save,instances,place,clear,rand,library})
for(const [k,v] of Object.entries(instances))console.log(k,v.length)
for(const [key,rows] of Object.entries(instances))if(key.startsWith('Grove')){
 const k=Number(key.slice(5))
 rows.forEach((row,i)=>forest[k===9?conifers[i%6]:k].push(row))
}
console.log('Permanent trees',Object.values(forest).map(a=>a.length))
save('Nature',{library,instances,extras,forest})
