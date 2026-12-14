import * as T from '/assets/three.module.js'
import {GLTFLoader} from '/assets/GLTFLoader.js'
import {height, roadX, towers, villages, slidePath, base,riverX,riverWidth,lakes,waterLevel} from '/assets/terrain.js'
import {surface} from './landscape.js'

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
  for(const [dx,dz] of [[27,11],[22,-25],[-18,-33]]) {
    dummy.position.set(base[0]+dx,20.07,base[1]+dz)
    dummy.scale.set(1.35,1.22,1.32)
    dummy.rotation.y=dx<0?Math.PI:0
    dummy.updateMatrix()
    homes.push(dummy.matrix.clone())
  }
  for(const village of villages) {
    const {x,z,r,level}=village
    const lanes=[]
    for(let i=-2;i<=2;i++) for(let j=-2;j<=2;j++) {
      const px=x+i*20+random()*3, pz=z+j*19+random()*3
      if (Math.hypot(i*20,j*19)>r-9 || Math.abs(px-roadX(pz))<15) continue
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
  const beams=[],feet=[],glass=[]
  const sections=[[0,5],[8,3.6],[18,2.1],[27,1.45],[35,.55],[40,.13]]
  for(let k=1;k<sections.length;k++) {
    const [lo,r0]=sections[k-1],[hi,r1]=sections[k]
    for (const sign of [-1,1]) for(const side of [-1,1]) {
      const a=v(sign*r0,lo,side*r0),b=v(sign*r1,hi,side*r1)
      beams.push(between(a,b,k<4?.18:.14))
      beams.push(between(a,v(-sign*r1,hi,side*r1),.09))
      beams.push(between(a,v(sign*r1,hi,-side*r1),.09))
      if(sign===1) beams.push(between(b,v(-r1,hi,side*r1),.12))
      if(side===1) beams.push(between(b,v(sign*r1,hi,-r1),.12))
      if(k===1) feet.push(between(v(a.x,-5,a.z),v(a.x,1,a.z),.73))
    }
  }
  for(const y of [26,33]) for(const sign of [-1,1]) {
    const reach=y===26?10:8
    const end=v(sign*reach,y,0)
    for(const dz of [-1,1]) {
      beams.push(between(v(0,y,dz*1.2),end,.19))
      beams.push(between(v(0,y+3,dz),end,.13))
    }
    for(let i=1;i<8;i++) {
      glass.push(between(v(end.x,y-i*.26,0),v(end.x,y-i*.26-.16,0),.34))
    }
  }
  const cylinder=new T.CylinderGeometry(1,1,1,5)
  const mark=13 // Representative incident location, close to the base.
  const foundations=towers.map(([x,z])=>v(x,height(x,z),z))
  const baseTransforms=foundations.map(p=>new T.Matrix4().makeTranslation(p.x,p.y,p.z))
  baseTransforms.splice(mark,1)
  for (const [parts,material] of [[beams,steel],[feet,concrete],[glass,insulator]]) {
    // Cull sections of the six-kilometre line outside the lens as a unit.
    for(let i=0;i<baseTransforms.length;i+=5) {
      const refs=baseTransforms.slice(i,i+5).flatMap(root=>parts.map(m=>root.clone().multiply(m)))
      scene.add(instances(cylinder,material,refs))
    }
    plane.add(instances(cylinder,material,parts))
  }
  plane.position.copy(foundations[mark])
  scene.add(plane)
  let lines
  function change(tilted) {
    plane.rotation.z=tilted?-.57:0
    if(lines) {
      scene.remove(lines)
      lines.geometry.dispose()
    }
    const points=[]
    for(const [x,h] of [[-10,24],[10,24],[-8,31],[8,31],[0,40]]) {
      const ends=foundations.map((p,i)=>v(x,h,0).applyAxisAngle(v(0,0,1),i===mark?plane.rotation.z:0).add(p))
      for(let n=1;n<ends.length;n++) {
        let prev=ends[n-1]
        for(let k=1;k<=12;k++) {
          const t=k/12
          const next=ends[n-1].clone().lerp(ends[n],t)
          next.y-=t*(1-t)*(tilted && (n===mark || n===mark+1) ? 44 : 17)
          points.push(prev,next)
          prev=next
        }
      }
    }
    lines=conductors(points,lines?.material)
    scene.add(lines)
  }
  change(false)
  return change
}

function landslide(scene,random) {
  const group=new T.Group()
  group.visible=false
  scene.add(group)
  const path=new T.CatmullRomCurve3(slidePath.map(([x,z])=>v(x,0,z)))
  const coords=[],uv=[],index=[],rocks=[],tints=[]
  const dummy=new T.Object3D()
  for(let i=0;i<=180;i++) {
    const t=i/180, center=path.getPoint(t), direction=path.getTangent(t)
    const r=(10+17*t+32*t**7)*(1+.1*Math.sin(i*.36)+.09*Math.sin(i*.143)+.05*random())
    for(let j=0;j<=10;j++) {
      const side=(j/5-1)*r
      const x=center.x+direction.z*side,z=center.z-direction.x*side
      const cross=1-Math.abs(j/5-1)
      const y=height(x,z)-.22+Math.sqrt(cross)*(.95+3.8*t**3+random()*.62)
      coords.push(x,y,z)
      uv.push(side*.081,t*47)
      if(i && j) {
        const a=i*11+j
        index.push(a-12,a-11,a,a,a-1,a-12)
      }
    }
    for(let k=0;k<6;k++) {
      const side=(random()*2-1)*r*1.06
      const x=center.x+direction.z*side,z=center.z-direction.x*side
      dummy.position.set(x,height(x,z)+Math.sqrt(Math.max(0,1-Math.abs(side)/r))*(1+3.8*t**3),z)
      dummy.rotation.set(random(),random()*tau,random())
      const size=.17+random()**4*(2.2+t)
      dummy.scale.set(size*1.4,size*.77,size)
      dummy.updateMatrix()
      rocks.push(dummy.matrix.clone())
      tints.push(new T.Color().setScalar(.56+random()*.8))
    }
  }
  const geom=new T.BufferGeometry()
  geom.setAttribute('position',new T.Float32BufferAttribute(coords,3))
  geom.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
  geom.setIndex(index)
  geom.computeVertexNormals()
  group.add(new T.Mesh(geom,new T.MeshLambertMaterial({map:surface('rock_face_03.jpg'),color:0xbb9071,side:T.DoubleSide})))
  const rock=surface('rock_face_03.jpg')
  group.add(instances(new T.DodecahedronGeometry(1,1),new T.MeshLambertMaterial({color:0xc6b5a0,map:rock}),rocks,tints))
  const fallen=[]
  for (let i=0;i<64;i++) {
    const t=random()*.98
    const p=path.getPoint(t), d=path.getTangent(t)
    const r=(i%2?1:-1)*(8+14*t+16*t**7)
    const a=v(p.x+d.z*r,0,p.z-d.x*r)
    const b=a.clone().addScaledVector(d,6+random()*9)
    a.y=height(a.x,a.z)+1
    b.y=height(b.x,b.z)+2
    fallen.push(between(a,b,.16+random()*.28))
  }
  // Material washed out of the gully deposits at the stream, downhill of the village.
  const waterline=riverX(194)+riverWidth(194)
  for(let i=0;i<26;i++){
    const z=182+random()*60
    const a=v(riverX(z)+riverWidth(z)-random()*24,.65,z)
    fallen.push(between(a,a.clone().add(v(random()*6-3,.08,4+random()*6)),.22))
  }
  group.add(instances(new T.CylinderGeometry(.47,1,1,7),new T.MeshLambertMaterial({color:0x4c3522}),fallen))
  const flood=meshPool(waterline,rock)
  group.add(flood)
  return group
}

function meshPool(waterline,rock) {
  const geom=new T.PlaneGeometry(1,1,34,14).rotateX(-Math.PI/2)
  const pts=geom.attributes.position
  for(let i=0;i<pts.count;i++){
    const u=pts.getX(i)+.5, side=pts.getZ(i)*2
    const x=waterline-8+(46-waterline)*u
    const z=191+32*u+Math.sin(u*7)*4+side*(5+16*u+3*Math.sin(u*13))
    pts.setXYZ(i,x,Math.max(.55,height(x,z)+1.05)-side*side*.97,z)
  }
  geom.computeVertexNormals()
  return new T.Mesh(geom,new T.MeshLambertMaterial({map:rock,color:0x917c63,side:T.DoubleSide}))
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
  const setTilt=grid(scene)
  const debris=landslide(scene,random)
  return {
    tilted:false, debris,
    toggleTower() { this.tilted=!this.tilted; setTilt(this.tilted) },
    clear() { if(this.tilted)this.toggleTower(); debris.visible=false }
  }
}

export function attachAircraft(birds,colors) {
  return loader.loadAsync('/assets/nature/linxun-uav.glb').then(({scene:body})=>{
    for(const [i,bird] of birds.entries()) {
      const copy=body.clone()
      copy.traverse(part=>{
        if(!part.isMesh) return
        part.castShadow=part.receiveShadow=true
        if(part.material.name==='Aircraft marking') {
          part.material=new T.MeshBasicMaterial({color:colors[i]})
        }
      })
      bird.root.add(copy)
    }
  })
}
