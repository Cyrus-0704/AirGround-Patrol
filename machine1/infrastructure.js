import * as T from '/assets/three.module.js'
import {GLTFLoader} from '/assets/GLTFLoader.js'
import {height, surfaceHeight, roadX, villages, slideZ, debrisDepth, laneX, base,riverX,riverWidth,lakes,waterLevel} from '/assets/terrain.js'
import {surface} from './landscape.js'
import {depot} from '/assets/stations.js'
import {bases,damagedTower,attachments,towerPoint,fallAngle,restingAngle,hangingEnd,wireHeight} from '/assets/tower.js'

const loader = new GLTFLoader()
const v = (x,y,z) => new T.Vector3(x,y,z)
const yAxis = v(0,1,0)
const tau = Math.PI*2

// Group static geometry into instance draws rather than thousands of tower/roof objects.
function instances(geometry,material,matrices,colors) {
  const obj=new T.InstancedMesh(geometry,material,matrices.length)
  matrices.forEach((matrix,i)=>{
    obj.setMatrixAt(i,matrix)
    if(colors) obj.setColorAt(i,colors[i])
  })
  return obj
}
function between(a,b,r) {
  const direction=b.clone().sub(a)
  const turn=new T.Quaternion().setFromUnitVectors(yAxis,direction.clone().normalize())
  return new T.Matrix4().compose(a.clone().lerp(b,.5),turn,v(r,direction.length(),r))
}

// A single repeating crop texture gives the aerial view visible rows and
// field margins without adding any geometry or a per-field material.
function cropRows() {
  const n=256, data=new Uint8Array(n*n*4)
  for(let y=0;y<n;y++) for(let x=0;x<n;x++) {
    const k=4*(y*n+x)
    const row=Math.sin(x*.44+.15*Math.sin(y*.09))
    const edge=Math.min(x,y,n-1-x,n-1-y)
    const shade=199+27*row+9*Math.sin(x*16+y*7)+13*Math.cos(y*.071)
    const value=edge<5?120:shade
    data[k]=value
    data[k+1]=value
    data[k+2]=value*.9
    data[k+3]=255
  }
  const map=new T.DataTexture(data,n,n)
  map.minFilter=T.LinearMipmapLinearFilter
  map.magFilter=T.LinearFilter
  map.generateMipmaps=true
  map.needsUpdate=true
  return map
}

function settlements(scene,random) {
  const homes=[], fields=[], blocks=[], colors=[]
  const tint=['#a6a667','#788e55','#657948','#ab995f','#7f6951','#98a066']
  const dummy=new T.Object3D()
  for(const [dx,dz] of depot.lodges) {
    dummy.position.set(base[0]+dx,20.07,base[1]+dz)
    dummy.scale.set(1.35,1.22,1.32)
    dummy.rotation.y=dx<0?Math.PI:0
    dummy.updateMatrix()
    homes.push(dummy.matrix.clone())
  }
  for(const village of villages) {
    const {x,z,r,level}=village
    const lanes=[]
    const road=x<0 ? laneX : roadX
    for(let i=-2;i<=2;i++) for(let j=-2;j<=2;j++) {
      const px=x+i*20+random()*3, pz=z+j*19+random()*3
      if (Math.hypot(i*20,j*19)>r-9 || Math.abs(px-road(pz))<12) continue
      if (i===0 || j===0 || random()>.84) {
        dummy.position.set(px,level+.22,pz)
        dummy.rotation.set(0,(random()-.5)*.09,0)
        dummy.scale.set(17,.22,15.5)
        dummy.updateMatrix()
        fields.push(dummy.matrix.clone())
        colors.push(new T.Color(tint[Math.floor(random()*tint.length)]))
        continue
      }
      dummy.position.set(px,level+.16,pz)
      dummy.rotation.set(0,Math.floor(random()*2)*Math.PI/2+.1*random(),0)
      dummy.scale.setScalar(.74+random()*.44)
      dummy.updateMatrix()
      homes.push(dummy.matrix.clone())
      dummy.position.set(px,level+.076,pz)
      dummy.scale.set(15,.14,12)
      dummy.updateMatrix()
      blocks.push(dummy.matrix.clone())
    }
    // The mountain village sits directly on its own road on the west bank.
    if(road===laneX) continue
    // A footpath from the village to the main road.
    const start=Math.min(x,roadX(z)), end=Math.max(x,roadX(z))
    for(let px=start;px<=end;px+=3) {
      const y=height(px,z)
      dummy.position.set(px,y+.24,z)
      dummy.rotation.set(0,0,Math.atan((height(px+1,z)-height(px-1,z))*.5))
      dummy.scale.set(3.4,.21,3)
      dummy.updateMatrix()
      lanes.push(dummy.matrix.clone())
    }
    blocks.push(...lanes)
  }
  const soil=surface('forest_floor.jpg')
  soil.repeat.set(2,2)
  scene.add(instances(new T.BoxGeometry(),new T.MeshLambertMaterial({map:soil,color:0xdfc6a1}),blocks))
  scene.add(instances(new T.BoxGeometry(),new T.MeshLambertMaterial({map:cropRows()}),fields,colors))
  // Project a soft contact shadow onto each flat homestead. One draw for all villages.
  const shade=document.createElement('canvas')
  shade.width=shade.height=128
  const ctx=shade.getContext('2d')
  ctx.shadowColor='#000'
  ctx.shadowBlur=8
  ctx.fillRect(12,13,104,102)
  const yardShadow=new T.MeshBasicMaterial({map:new T.CanvasTexture(shade),color:0x151c23,opacity:.42,
    transparent:true,depthWrite:false})
  const footprints=homes.map(m=>{
    const shadow=m.clone().scale(v(13.8,1,10.4))
    shadow.elements[12]+=1.72
    shadow.elements[13]+=.035
    shadow.elements[14]+=1.29
    return shadow
  })
  scene.add(instances(new T.PlaneGeometry().rotateX(-Math.PI/2),yardShadow,footprints))
  loader.load('/assets/nature/cottage.glb', ({scene:house}) => {
    house.updateMatrixWorld(true)
    house.traverse(part=>{
      if (!part.isMesh) return
      const m=part.material.clone()
      m.roughness=.78
      const paint=homes.map((_,i)=>m.name==='Roof tiles' ?
        (i%4===1 ? new T.Color(.22,.54,.92) : new T.Color(1,.84,.76)).multiplyScalar(.42+random()*.87)
        : new T.Color(.8+random()*.23,.77+random()*.23,.76+random()*.25))
      const cottages=instances(part.geometry,m,homes.map(a=>a.clone().multiply(part.matrixWorld)),paint)
      cottages.receiveShadow=cottages.castShadow=true
      scene.add(cottages)
    })
  })
}

// Antialias in screen space. Native WebGL lines stay a hard black pixel
// even when a cable projects to a fraction of the width of a tower lattice.
function conductors(points,material) {
  const vertices=[],tangents=[],sides=[],index=[]
  for(let i=0;i<points.length;i+=2) {
    const a=points[i],b=points[i+1]
    const t=b.clone().sub(a)
    const k=vertices.length/3
    for(const p of [a,b]) for(const sign of [-1,1]) {
      vertices.push(p.x,p.y,p.z)
      tangents.push(t.x,t.y,t.z)
      sides.push(sign)
    }
    index.push(k,k+1,k+2,k+2,k+1,k+3)
  }
  const geometry=new T.BufferGeometry()
  geometry.setAttribute('position',new T.Float32BufferAttribute(vertices,3))
  geometry.setAttribute('tangent3',new T.Float32BufferAttribute(tangents,3))
  geometry.setAttribute('side',new T.Float32BufferAttribute(sides,1))
  geometry.setIndex(index)
  const ribbon=material || new T.ShaderMaterial({
    uniforms:{viewportPx:{value:new T.Vector4()}},
    transparent:true,depthWrite:false,side:T.DoubleSide,forceSinglePass:true,
    vertexShader:`
      uniform vec4 viewportPx;
      attribute vec3 tangent3;
      attribute float side;
      varying float edge, alpha;
      void main() {
        vec4 clip=projectionMatrix*viewMatrix*vec4(position,1.);
        vec4 normalDir=projectionMatrix*viewMatrix*vec4(tangent3,0.);
        vec2 size=max(viewportPx.zw,vec2(1.));
        vec2 axis=(normalDir.xy*clip.w-clip.xy*normalDir.w)*size;
        vec2 normal=vec2(-axis.y,axis.x)/max(length(axis),.0001);
        float d=length(position-cameraPosition);
        float radius=clamp(19./max(1.,d),.64,2.8);
        clip.xy+=normal*side*(radius+.63)*2.*clip.w/size;
        edge=side;
        alpha=(1.-smoothstep(125.,815.,d))*(.22+.65*(1.-smoothstep(50.,335.,d)));
        gl_Position=clip;
      }`,
    fragmentShader:`
      varying float edge, alpha;
      void main() {
        gl_FragColor=vec4(.026,.036,.042,alpha*(1.-smoothstep(.06,1.,abs(edge))));
        #include <colorspace_fragment>
      }`
  })
  const mesh=new T.Mesh(geometry,ribbon)
  mesh.onBeforeRender=renderer=>renderer.getCurrentViewport(ribbon.uniforms.viewportPx.value)
  return mesh
}

function grid(scene) {
  const plane=new T.Group()
  const steel=new T.MeshStandardMaterial({color:0x98a6aa,roughness:.52,metalness:.32})
  // Preserve the silhouette when a physical steel strut becomes sub-pixel.
  steel.onBeforeCompile=shader=>{
    shader.vertexShader=shader.vertexShader.replace('#include <begin_vertex>',`
      #include <begin_vertex>
      vec4 post=modelViewMatrix*instanceMatrix*vec4(0.,0.,0.,1.);
      transformed.xz*=1.+1.55*smoothstep(168.,1120.,-post.z);
    `)
  }
  const concrete=new T.MeshLambertMaterial({color:0xa3a197})
  const insulator=new T.MeshStandardMaterial({color:0x4d7573,roughness:.31})
  const beams=[],upper=[],glass=[],lower=[]
  function strut(a,b,r,bottom=false) {
    const m=between(a,b,r)
    beams.push(m)
    if(bottom)lower.push({a,b,r})
    else upper.push(m)
  }
  const sections=[[0,5],[8,3.6],[18,2.1],[27,1.45],[35,.55],[40,.13]]
  for(let k=1;k<sections.length;k++) {
    const [lo,r0]=sections[k-1],[hi,r1]=sections[k]
    for (const sign of [-1,1]) for(const side of [-1,1]) {
      const a=v(sign*r0,lo,side*r0),b=v(sign*r1,hi,side*r1)
      strut(a,b,k<4?.18:.14,k===1)
      strut(a,v(-sign*r1,hi,side*r1),.09,k===1)
      strut(a,v(sign*r1,hi,-side*r1),.09,k===1)
      if(sign===1)strut(b,v(-r1,hi,side*r1),.12)
      if(side===1)strut(b,v(sign*r1,hi,-r1),.12)
    }
  }
  for(const y of [26,33]) for(const sign of [-1,1]) {
    const reach=y===26?10:8
    const end=v(sign*reach,y,0)
    for(const dz of [-1,1]) {
      strut(v(0,y,dz*1.2),end,.19)
      strut(v(0,y+3,dz),end,.13)
    }
    for(let i=1;i<8;i++) {
      glass.push(between(v(end.x,y-i*.26,0),v(end.x,y-i*.26-.16,0),.34))
    }
  }
  const cylinder=new T.CylinderGeometry(1,1,1,5)
  const mark=damagedTower
  const foundations=bases.map(p=>v(...p)),base=foundations[mark]
  const feet=[]
  for(const [x,y,z] of bases)for(const i of [-5,5])for(const j of [-5,5]) {
    const u=x+i,w=z+j
    feet.push(between(v(u,surfaceHeight(u,w)-.42,w),v(u,y+.12,w),.76))
  }
  scene.add(instances(cylinder,concrete,feet))
  const baseTransforms=foundations.map(p=>new T.Matrix4().makeTranslation(p.x,p.y,p.z))
  baseTransforms.splice(mark,1)
  for (const [parts,material] of [[beams,steel],[glass,insulator]]) {
    for(let i=0;i<baseTransforms.length;i+=5) {
      const refs=baseTransforms.slice(i,i+5).flatMap(root=>parts.map(m=>root.clone().multiply(m)))
      scene.add(instances(cylinder,material,refs))
    }
  }
  const folded=new T.InstancedMesh(cylinder,steel,lower.length*2)
  const strings=new T.InstancedMesh(cylinder,insulator,glass.length)
  folded.frustumCulled=strings.frustumCulled=false
  plane.add(instances(cylinder,steel,upper))
  plane.name='Tower crown'
  folded.name='Tower lower bay'
  strings.name='Tower insulators'
  scene.add(plane,folded,strings)
  const point=(a,p)=>v(...towerPoint(a,p.x,p.y,p.z))
  function span(points,a,b,sag,steps) {
    let prev=a
    for(let k=1;k<=steps;k++) {
      const t=k/steps,next=a.clone().lerp(b,t)
      next.y=wireHeight(next.x,next.y,next.z,sag,t)
      points.push(prev,next)
      prev=next
    }
  }
  const normalEnd=(i,x,h)=>foundations[i].clone().add(v(x,h-(x?2:0),0))
  const fixed=[]
  for(const [x,h] of attachments)for(let i=1;i<bases.length;i++)
    if(i!==mark && i!==mark+1)span(fixed,normalEnd(i-1,x,h),normalEnd(i,x,h),4.25,22)
  const far=conductors(fixed)
  scene.add(far)
  let lines,elapsed=0
  const state={angle:0,focus:v(),set,update}
  function pose(a) {
    state.angle=a
    state.focus.set(...towerPoint(a,0,24))
    plane.rotation.z=-a
    plane.position.set(...towerPoint(a,0,0))
    let n=0
    for(const {a:foot,b:joint,r} of lower) {
      const start=foot.clone().add(base),end=point(a,joint)
      // A shortening strut folds outwards at its midpoint. Preserve both
      // endpoints and the original total length in compression.
      const middle=start.clone().lerp(end,.5)
      const kink=.5*Math.sqrt(Math.max(0,foot.distanceToSquared(joint)-start.distanceToSquared(end)))
      const side=v(end.z-start.z,0,start.x-end.x).normalize()
      if(side.x*foot.x+side.z*foot.z<0)side.negate()
      middle.addScaledVector(side,kink)
      folded.setMatrixAt(n++,between(start,middle,r))
      folded.setMatrixAt(n++,between(middle,end,r))
    }
    n=0
    const points=[]
    for(const [x,h] of attachments) {
      const end=v(...hangingEnd(x,h,a))
      if(x) {
        const tip=v(...towerPoint(a,x,h))
        for(let k=1;k<8;k++)strings.setMatrixAt(n++,between(
          tip.clone().lerp(end,k*.13),tip.clone().lerp(end,k*.13+.08),.34))
      }
      const sag=4.25+7.8*Math.sin(a)
      for(const i of [mark-1,mark+1])span(points,normalEnd(i,x,h),end,sag,52)
    }
    folded.instanceMatrix.needsUpdate=strings.instanceMatrix.needsUpdate=true
    if(!lines) {
      lines=conductors(points,far.material)
      lines.name='Tower spans'
      lines.frustumCulled=false
      scene.add(lines)
    } else {
      const {position,tangent3}=lines.geometry.attributes
      for(let i=0;i<points.length;i+=2) {
        const from=points[i],to=points[i+1]
        for(let k=0;k<4;k++) {
          const p=k<2?from:to
          position.setXYZ(2*i+k,p.x,p.y,p.z)
          tangent3.setXYZ(2*i+k,to.x-from.x,to.y-from.y,to.z-from.z)
        }
      }
      position.needsUpdate=tangent3.needsUpdate=true
    }
  }
  function set(tilted,animated=false) {
    elapsed=animated && tilted?0:Infinity
    pose(tilted && !animated?restingAngle:0)
  }
  function update(dt) {
    if(!Number.isFinite(elapsed))return
    elapsed+=dt
    pose(fallAngle(elapsed))
    if(elapsed>=3.65)elapsed=Infinity
  }
  set(false)
  return state
}

function landslide(scene,random) {
  const group=new T.Group()
  group.visible=false
  scene.add(group)
  // Small scoured stones upstream, mixed blocks, lateral levees and logs at the toe.
  const matrix=new T.Object3D(), stones=[], tints=[], logs=[]
  for(let i=0;i<6800;i++){
    const x=-1600+random()*660
    const spread=44+T.MathUtils.smoothstep(x,-1230,-1020)*60
    const z=slideZ(x)+(random()*2-1)*spread
    const inside=debrisDepth(x,z)
    if(inside<.2) continue
    const fan=T.MathUtils.smoothstep(x,-1220,-1000)
    const edge=1-T.MathUtils.smoothstep(inside,2,12)
    if(random()>.43+edge*.38+fan*.18) continue
    const y=bankFloor(x,z)
    const size=.16+random()**3*(1.17+edge*.7+fan*1.16)
    matrix.position.set(x,y+.16*size,z)
    matrix.scale.set(size*(.93+.55*random()),size*(.41+.39*random()),size*.87)
    matrix.rotation.set((random()-.5)*.66,random()*tau,(random()-.5)*.72)
    matrix.updateMatrix()
    stones.push(matrix.matrix.clone())
    tints.push(new T.Color(random()<.42 ? 0xb2b0a9 : 0xd5c6b2).multiplyScalar(.71+random()*.83))
    if(random()<.053 && inside>3) {
      const dx=4+random()*9,dz=(slideZ(x+dx)-slideZ(x))*.7+random()*9-4.5
      logs.push(between(v(x,y+.21,z),v(x+dx,bankFloor(x+dx,z+dz)+.26,z+dz),.15+.19*random()))
    }
  }
  const stone=new T.DodecahedronGeometry(1,0)
  const grain=surface('rock_face_03.jpg')
  group.add(instances(stone,new T.MeshLambertMaterial({map:grain,color:0xffffff}),stones,tints))
  group.add(instances(new T.CylinderGeometry(.52,1,1,6),new T.MeshLambertMaterial({color:0x4b372b}),logs))
  return group
}

// Sample the exact rendered 10 m triangles, including the shallow shelf.
// Analytical height alone leaves small stones floating on a convex bend.
function bankFloor(x,z) {
  const x0=10*Math.floor(x/10),z0=10*Math.floor(z/10)
  const u=(x-x0)/10,v=(z-z0)/10
  const a=height(x0+10,z0),b=height(x0,z0+10)
  if(u+v<1) return (1-u-v)*height(x0,z0)+u*a+v*b
  return (u+v-1)*height(x0+10,z0+10)+(1-v)*a+(1-u)*b
}

function riverBanks(scene,random) {
  // Each bend and the independent lake get their own culling volume. The
  // original whole-river instance batches rendered both banks even kilometres away.
  const stoneGeometry=new T.DodecahedronGeometry(.95)
  const shrubGeometry=new T.IcosahedronGeometry(1,0)
  const rock=new T.MeshLambertMaterial({map:surface('rock_face_03.jpg'),color:0xc3c5c3})
  const leaves=new T.MeshLambertMaterial({map:surface('forest_floor.jpg'),color:0x94b475})
  const temp=new T.Object3D()
  function reach(count,point) {
    const stones=[],paints=[],shrubs=[]
    let cluster
    for(let i=0;i<count;i++) {
      if(!cluster || random()>.66) {
        const [x,z,nx,nz]=point(i)
        const s=3.6+4.2*Math.sin(z*.053+x*.026)+(random()-.5)*8
        cluster={x:x+nx*s,z:z+nz*s,nx,nz,radius:.58+1.54*random()**2}
      }
      const {x,z,nx,nz,radius}=cluster
      const px=x+(random()-.5)*radius*5, pz=z+(random()-.5)*radius*5
      const w=radius*(.25+.78*random()**2)
      const floor=bankFloor(px,pz)
      if(floor<waterLevel-w*.45) continue
      temp.position.set(px,floor-w*.115,pz)
      temp.rotation.set(random()*.38,random()*tau,random()*.26)
      temp.scale.set((.85+random()*.87)*w,(.41+random()*.32)*w,w)
      temp.updateMatrix()
      stones.push(temp.matrix.clone())
      paints.push(new T.Color().setScalar(.53+random()*.71))
      if(i%3===0) {
        const distance=4+random()*10
        const bx=px+nx*distance,bz=pz+nz*distance
        const size=.5+random()*1.22
        const by=bankFloor(bx,bz)
        if(by<=waterLevel+.55) continue
        temp.position.set(bx,by-.12*size,bz)
        temp.scale.set(size*(1.07+random()*.64),size*.82,size)
        temp.updateMatrix()
        shrubs.push(temp.matrix.clone())
      }
    }
    for(const mesh of [instances(stoneGeometry,rock,stones,paints),instances(shrubGeometry,leaves,shrubs)]) {
      mesh.computeBoundingSphere()
      const full=mesh.count
      mesh.onBeforeRender=(_renderer,_scene,camera)=>{
        const distance=mesh.boundingSphere.center.distanceTo(camera.position)-mesh.boundingSphere.radius
        const lod=camera.userData.stream?340:560
        mesh.count=distance>lod*1.75 ? 0 : distance>lod ? Math.round(full*.21) : full
      }
      mesh.matrixAutoUpdate=false
      scene.add(mesh)
    }
  }
  for(let start=-3200;start<3200;start+=400) {
    reach(310,i=>{
      const z=start+random()*400,sign=i%2?1:-1
      return [riverX(z)+sign*riverWidth(z),z,sign,0]
    })
  }
  for(const lake of lakes) {
    reach(650,()=>{
      const index=random()*lake.shore.length,k=Math.floor(index)
      const [ax,az]=lake.shore[k],[bx,bz]=lake.shore[(k+1)%lake.shore.length]
      const dx=bx-ax,dz=bz-az,length=Math.hypot(dx,dz)
      return [ax+dx*(index-k),az+dz*(index-k),dz/length,-dx/length]
    })
  }
}

export function infrastructure(scene, random) {
  settlements(scene, random)
  riverBanks(scene,random)
  const tower=grid(scene)
  const debris=landslide(scene,random)
  return {
    tilted:false, debris,tower,
    toggleTower(animated=false) { this.tilted=!this.tilted; tower.set(this.tilted,animated) },
    clear() { if(this.tilted)this.toggleTower(); debris.visible=false }
  }
}

export function attachAircraft(vehicles,colors,airCount) {
  async function attach(file,start,end,rover) {
    const {scene:body}=await loader.loadAsync('/assets/nature/linxun-'+file+'.glb')
    for(let i=start;i<end;i++) {
      const vehicle=vehicles[i], copy=body.clone()
      const marking=new T.MeshBasicMaterial({color:colors[i]})
      copy.traverse(part=>{
        if(!part.isMesh) return
        part.castShadow=part.receiveShadow=true
        if(part.material.name===(rover?'Rover marking':'Aircraft marking')) part.material=marking
      })
      if(rover) {
        vehicle.head=copy.getObjectByName('CameraRig')
        vehicle.wheels=['FL','FR','RL','RR'].map(name=>copy.getObjectByName('Wheel_'+name))
      }
      vehicle.root.add(copy)
    }
  }
  return Promise.all([attach('uav',0,airCount,false),attach('ugv',airCount,vehicles.length,true)])
}
