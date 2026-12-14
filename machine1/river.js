import * as T from '/assets/three.module.js'
import {riverX, riverWidth, lakes, waterLevel, waterDistance} from '/assets/terrain.js'

// Water follows the channel. Lateral coordinate, channel length and depth drive the surface.
function riverbed() {
  const coords=[],indices=[],flow=[]
  const bands=14
  let length=0,last=riverX(-4590)
  for(let i=0;i<=918;i++) {
    const z=i*10-4590
    const center=riverX(z),w=riverWidth(z)
    length+=Math.hypot(center-last,10)
    last=center
    for(let j=0;j<=bands;j++) {
      const lateral=(j/bands*2-1)*(w+22)
      const shore=w-Math.abs(lateral)
      const rapid=T.MathUtils.smoothstep(60-w,10,35)
      coords.push(center+lateral,waterLevel,z)
      flow.push(lateral,length,shore,rapid)
      if (i && j) {
        const a=i*(bands+1)+j
        indices.push(a-bands-2,a-1,a-bands-1,a-bands-1,a-1,a)
      }
    }
  }
  // Fan rings use the exact same radial coast as the map and terrain height function.
  for(const lake of lakes) {
    const offset=coords.length/3, steps=lake.shore.length
    for(let ring=0;ring<=12;ring++) {
      const scale=ring/10
      for(let i=0;i<steps;i++) {
        const [a,b]=lake.shore[i]
        const x=lake.x+(a-lake.x)*scale,z=lake.z+(b-lake.z)*scale
        coords.push(x,waterLevel,z)
        flow.push(x,z,-waterDistance(x,z),0)
        if(!ring) continue
        const last=offset+(ring-1)*steps
        const inner=last+i,next=last+(i+1)%steps
        if(ring>1) indices.push(inner,next,inner+steps)
        indices.push(next,next+steps,inner+steps)
      }
    }
  }
  const geometry=new T.BufferGeometry()
  geometry.setAttribute('position',new T.Float32BufferAttribute(coords,3))
  geometry.setAttribute('channel',new T.Float32BufferAttribute(flow,4))
  geometry.setIndex(indices)
  return geometry
}

const vertex=`
  varying vec3 pos;
  varying vec4 flow;
  attribute vec4 channel;
  uniform float clock;
  void main(){
    flow=channel;
    pos=position;
    float k=channel.y*.52-clock*1.5;
    pos.y+=(.018+.081*flow.w)*(sin(k+channel.x*.4)+sin(k*.81-channel.x*.66))*smoothstep(0.,8.,flow.z);
    gl_Position=projectionMatrix*viewMatrix*vec4(pos,1.);
  }`

const fragment=`
  uniform float clock,density,daylight,rain,overcast;
  uniform vec2 wind,offset;
  uniform vec3 air;
  uniform sampler2D pebble,mirrorMap,field,skyMap;
  uniform mat4 mirrorProjection;
  uniform bool highQuality,mud,loaded;
  varying vec3 pos;
  varying vec4 flow;
  void main(){
    vec3 eye=cameraPosition-pos;
    vec3 v=normalize(eye);
    float bank=max(0.,flow.z), rapid=flow.w;
    vec2 drift=offset*.014;
    vec2 uv=pos.xz-.68*drift;
    float wave=texture2D(field,(uv+vec2(clock*.04,-clock*.11))/94.).r;
    vec2 current=flow.xy*vec2(.71,1.15)-vec2(0.,clock*(.32+rapid*1.9));
    vec2 a=texture2D(field,(current+wave*1.7-drift)/30.).rg-.5;
    vec2 b=texture2D(field,vec2(uv.y,-uv.x)*.048+wave*.038+drift*.086).rg-.5;
    vec2 swell=(a+b*.65)*(.087+.06*rapid+.004*length(wind)+.06*rain);
    vec3 normal=normalize(vec3(swell.x,1.,swell.y));
    float edge=pow(1.-clamp(dot(normal,v),0.,1.),3.);
    float deepness=smoothstep(-1.,24.,bank+6.*(wave-.5));
    vec3 deep=mix(vec3(.008,.077,.087),vec3(.011,.187,.157),wave);
    vec3 bed=texture2D(pebble,(pos.xz+normal.xz*3.)/6.).rgb;
    vec3 shallow=mix(bed*vec3(.80,.89,.61),vec3(.061,.226,.178),smoothstep(0.,8.,bank));
    vec3 water=mix(shallow,deep,deepness);
    vec3 ray=reflect(-v,normal);
    vec2 skyUV=vec2(fract(atan(ray.z,ray.x)*.159155+.37),asin(clamp(ray.y,0.,1.))*.31831+.5);
    vec3 sky=loaded ? vec3(1.)-exp(-texture2D(skyMap,skyUV).rgb*1.32) : vec3(.24,.48,.66);
    sky=mix(sky,air,.21+.45*overcast);
    vec3 reflection=mix(vec3(.027,.080,.051),sky,smoothstep(1.,36.,bank+wave*8.));
    if(highQuality) {
      vec4 reprojection=mirrorProjection*vec4(pos,1.);
      vec2 st=reprojection.xy/reprojection.w*.5+.5+normal.xz*.14;
      float margin=min(min(st.x,1.-st.x),min(st.y,1.-st.y));
      if(reprojection.w>0. && margin>0.) reflection=mix(reflection,texture2D(mirrorMap,st).rgb,smoothstep(0.,.075,margin));
    }
    if(mud) {
      float down=pos.z-188.;
      float width=10.+.24*max(down,0.);
      float wash=smoothstep(-40.,0.,down)*(1.-smoothstep(170.,585.,down));
      float plume=wash*(1.-smoothstep(0.,width,abs(bank-10.-down*.12+16.*(wave-.5))));
      water=mix(water,vec3(.205,.114,.052)*(.65+.46*wave),clamp(plume*1.55,0.,1.));
    }
    water=mix(water*daylight,reflection,.125+.75*edge);
    float sun=max(0.,dot(ray,normalize(vec3(-.62,.92,-.41))));
    water+=vec3(1.,.89,.66)*(pow(sun,135.)*1.6+.12*pow(sun,19.))*(1.-overcast*.94);
    float ripples=a.y+b.x+.44*wave;
    float foam=smoothstep(.43,.92,ripples)*exp(-bank*.131)*(.33+.48*rapid);
    water=mix(water,vec3(.78,.86,.8)*daylight,foam);
    float mist=1.-exp(-pow(length(eye)*density,2.));
    gl_FragColor=vec4(mix(water,air,mist),1.);
    #include <colorspace_fragment>
  }`

export function river(scene,pebble,skyUniforms) {
  const target=new T.WebGLRenderTarget(512,256,{depthBuffer:true})
  const mirror=new T.PerspectiveCamera()
  const toward=new T.Vector3()
  const plane=new T.Plane(),clip=new T.Vector4(),q=new T.Vector4()
  const uniforms={
    ...skyUniforms,pebble:{value:pebble},mirrorMap:{value:target.texture},
    mirrorProjection:{value:new T.Matrix4()},mud:{value:false},highQuality:{value:false}
  }
  const surface=new T.Mesh(riverbed(),new T.ShaderMaterial({vertexShader:vertex,fragmentShader:fragment,uniforms}))
  scene.add(surface)
  let next=0
  function reflect(renderer,camera,now) {
    const p=camera.position
    camera.getWorldDirection(toward)
    // Reuse the HDR sky on airborne cameras. Only the primary view looking at
    // nearby water needs a periodically refreshed planar reflection.
    const close=waterDistance(p.x,p.z)<120
      || waterDistance(p.x+toward.x*220,p.z+toward.z*220)<150
      || waterDistance(p.x+toward.x*460,p.z+toward.z*460)<165
    uniforms.highQuality.value=!camera.userData.stream && close && p.y>waterLevel && toward.y<.4
    if (!uniforms.highQuality.value || now<next) return
    next=now+160
    mirror.copy(camera,false)
    mirror.position.y=2*waterLevel-p.y
    toward.y*=-1
    mirror.up.set(0,1,0).applyQuaternion(camera.quaternion)
    mirror.up.y*=-1
    mirror.lookAt(toward.add(mirror.position))
    mirror.updateMatrixWorld()
    uniforms.mirrorProjection.value.multiplyMatrices(mirror.projectionMatrix,mirror.matrixWorldInverse)

    // Oblique near plane clips the river bottom out of the reflected scene.
    plane.normal.set(0,1,0)
    plane.constant=-waterLevel
    plane.applyMatrix4(mirror.matrixWorldInverse)
    clip.set(plane.normal.x,plane.normal.y,plane.normal.z,plane.constant)
    const m=mirror.projectionMatrix.elements
    q.set((Math.sign(clip.x)+m[8])/m[0],(Math.sign(clip.y)+m[9])/m[5],-1,(1+m[10])/m[14])
    clip.multiplyScalar(2/clip.dot(q))
    m[2]=clip.x
    m[6]=clip.y
    m[10]=clip.z+1
    m[14]=clip.w
    const saved=renderer.getRenderTarget()
    surface.visible=false
    try {
      renderer.setRenderTarget(target)
      renderer.render(scene,mirror)
    } finally {
      renderer.setRenderTarget(saved)
      surface.visible=true
    }
  }
  return {reflect,uniforms}
}
