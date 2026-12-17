import * as T from '/assets/three.module.js'
import {GLTFLoader} from '/assets/GLTFLoader.js'
import {clone} from '/assets/SkeletonUtils.js'
import {surfaceHeight} from '/assets/terrain.js'
import {walker,scatter} from './movement.js'
import {loadHiker} from './hiker.js'

// Authored loops travel in place. Strides are in world metres per cycle.
const species=[
  {name:'Bear',count:2,scale:1.07,speed:2.6,strides:[1.69,3.26],feet:.018},
  {name:'Boar',count:10,scale:1.13,speed:2.65,strides:[1.05,2.2],feet:.006},
  {name:'Stag',count:9,scale:.94,speed:3.3,strides:[1.36,2.75],feet:-.034},
  {name:'Tiger',count:4,scale:.0096,speed:3.85,strides:[2.85,2.85],feet:.054},
  {name:'Sheep',count:10,scale:.242,speed:1.91,strides:[2.15,1.76],feet:.012},
  {name:'Cow',file:'Cattle',count:7,scale:1,speed:1.13,strides:[1.65034,1.65034],feet:0},
  {name:'Person',count:5,speed:2.36}
]
const loader=new GLTFLoader()
function animal(gltf,spec) {
  const model=clone(gltf.scene)
  model.scale.setScalar(spec.scale)
  model.position.y=spec.feet
  const mixer=new T.AnimationMixer(model)
  const clip=pattern=>gltf.animations.find(a=>pattern.test(a.name))
  const idle=clip(/idle$/i), fast=clip(/run$|gallop$/i), slow=clip(/walk$/i)
  const walk=mixer.clipAction(slow||fast).play()
  const run=slow && fast ? mixer.clipAction(fast).play() : null
  const rest=idle ? mixer.clipAction(idle).play() : null
  let phase=Math.random(),previous
  function animate(t,p) {
    const moving=rest ? T.MathUtils.smoothstep(p.speed,.05,.55) : 1
    const blend=run ? T.MathUtils.smoothstep(p.speed,spec.speed*.63,spec.speed*.99) : 0
    const stride=T.MathUtils.lerp(spec.strides[0],spec.strides[1],blend)
    phase=(phase+(p.distance-(previous??0))/stride)%1
    previous=p.distance
    walk.time=phase*walk.getClip().duration
    walk.weight=moving*(1-blend)
    if(run){run.time=phase*fast.duration;run.weight=moving*blend}
    if(rest){rest.time=t%idle.duration;rest.weight=1-moving}
    mixer.update(0)
  }
  return {model,animate}
}

export function addWildlife(scene) {
  const root=new T.Group(), actors=[], tasks=[]
  const spots=scatter(species.reduce((sum,s)=>sum+s.count,0))
  const shadowShape=new T.CircleGeometry(1,16).rotateX(-Math.PI/2)
  const shadowPaint=new T.MeshBasicMaterial({color:0x1a1e12,transparent:true,opacity:.27,depthWrite:false})
  scene.add(root)
  for(const spec of species) {
    const person=spec.name==='Person'
    const url='/assets/nature/animals/'+(spec.file||spec.name)+'.glb'
    const data=person?null:loader.loadAsync(url)
    for(let i=0;i<spec.count;i++) {
      const group=new T.Group(),body=new T.Group()
      if(spec.name==='Bear' && i===1)body.scale.setScalar(.62)
      group.name=spec.name
      group.userData.person=person
      group.visible=false
      const shade=new T.Mesh(shadowShape,shadowPaint)
      shade.scale.set(person?.32:.46,1,person?.35:.82)
      shade.position.y=.018
      group.add(body)
      body.add(shade)
      root.add(group)
      const actor={group,body,person,...walker(spots.pop(),spec.speed*body.scale.x)}
      actors.push(actor)
      tasks.push((async()=>{
        const rig=person ? await loadHiker(i) : animal(await data,{...spec,speed:spec.speed*body.scale.x,
          strides:spec.strides.map(step=>step*body.scale.x)})
        body.add(rig.model)
        actor.animate=rig.animate
        group.visible=true
      })())
    }
  }
  const tracks=actors.map(a=>a.p)
  let previous
  function update(time,vehicles=[]) {
    const dt=previous==null?0:Math.max(0,Math.min(.1,time-previous))
    previous=time
    for(const {group,step,p,person,animate} of actors) {
      step(dt,tracks,vehicles)
      const y=surfaceHeight(p.x,p.z)
      group.position.set(p.x,y,p.z)
      const dx=Math.sin(p.yaw),dz=Math.cos(p.yaw)
      const pitch=Math.atan(surfaceHeight(p.x-.5*dx,p.z-.5*dz)-surfaceHeight(p.x+.5*dx,p.z+.5*dz))
      const roll=Math.atan(surfaceHeight(p.x+.5*dz,p.z-.5*dx)-surfaceHeight(p.x-.5*dz,p.z+.5*dx))
      group.rotation.set(person?0:pitch,p.yaw,person?0:roll,'YXZ')
      animate?.(time,p,dt)
    }
  }
  function visibleFrom(camera) {
    for(const {body,group} of actors)body.visible=group.position.distanceToSquared(camera.position)<550**2
  }
  update(0)
  return {root,ready:Promise.all(tasks),update,visibleFrom}
}
