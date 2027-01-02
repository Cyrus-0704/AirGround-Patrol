import {AnimationMixer, MathUtils} from '/assets/three.module.js'
import {clone} from '/assets/SkeletonUtils.js'
import {GLTFLoader} from '/assets/GLTFLoader.js'

// The clips retain their authored skeleton tracks. Only forward travel was
// extracted at export. Each value aligns the left foot's planted phase.
const people = [
  {file:'Male_Adult_10',offset:[.075,.985,.50],sole:.005},
  {file:'Female_Adult_01',offset:[.55,.47,.48],sole:.008}
]

export async function loadHiker(index) {
  const asset=people[index%people.length]
  const {file,offset,sole}=asset
  asset.loading??=new GLTFLoader().loadAsync('/assets/nature/people/'+file+'.glb')
  const {scene,animations}=await asset.loading
  const model=clone(scene)
  const {stride,height}=model.userData
  const scale=1.78/height
  model.scale.setScalar(scale)
  model.position.y=sole
  const mixer=new AnimationMixer(model)
  const action=name=>mixer.clipAction(animations.find(a=>a.name===name)).play()
  const idle=action('Idle'), gaits=['Walk','Jog','Run'].map(action)
  let previous, phase=0
  function animate(timeSeconds,p,dt) {
    const step=previous==null?0:Math.max(0,p.distance-previous)
    previous=p.distance
    const speed=dt>0?step/dt:p.speed
    const moving=MathUtils.smoothstep(speed,.03,.48)
    const jog=MathUtils.smoothstep(speed,1.46,2.05)
    const run=MathUtils.smoothstep(speed,2.42,3)
    const weights=[1-jog,jog-run,run]
    const metres=weights[0]*stride.Walk+weights[1]*stride.Jog+weights[2]*stride.Run
    phase=(phase+step/(scale*metres))%1
    idle.time=(timeSeconds+index*1.7)%idle.getClip().duration
    idle.weight=1-moving
    gaits.forEach((a,i)=>{
      a.weight=moving*weights[i]
      a.time=((phase+offset[i])%1)*a.getClip().duration
    })
    mixer.update(0)
  }
  idle.weight=1
  for(const gait of gaits) gait.weight=0
  mixer.update(0)
  return {model,animate}
}
