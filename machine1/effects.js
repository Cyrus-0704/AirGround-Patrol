import * as T from '/assets/three.module.js'
import {height, forestSite} from '/assets/terrain.js'

// Seamless octave noise shared by all the rising flame sheets and billowing smoke.
function turbulence(random) {
  const size=256
  const field=new Uint8Array(size*size)
  for (let n=4; n<=128; n*=2) {
    const grid=Float32Array.from({length:n*n},random)
    const sample=(x,y)=>grid[(x%n)+n*(y%n)]
    const smooth=t=>t*t*(3-2*t)
    for(let j=0;j<size;j++) for(let i=0;i<size;i++) {
      const x=i*n/size,y=j*n/size,a=Math.floor(x),b=Math.floor(y)
      const u=smooth(x-a),v=smooth(y-b)
      const north=sample(a,b)*(1-u)+sample(a+1,b)*u
      const south=sample(a,b+1)*(1-u)+sample(a+1,b+1)*u
      field[j*size+i]+=Math.round(((1-v)*north+v*south)*116*Math.pow(4/n,.86))
    }
  }
  const tex=new T.DataTexture(field,size,size,T.RedFormat)
  tex.wrapS=tex.wrapT=T.RepeatWrapping
  tex.minFilter=tex.magFilter=T.LinearFilter
  tex.needsUpdate=true
  return tex
}

const vertex=`
  attribute vec4 origin;
  attribute vec3 parameters;
  uniform float clock;
  #ifdef SMOKE
    attribute vec2 displacement;
  #endif
  uniform float density;
  varying vec2 vUv;
  varying float seed;
  varying float age;
  varying float haze;
  void main() {
    seed=parameters.z;
    age=fract(seed+clock*origin.w);
    vUv=uv;
    vec3 center=origin.xyz;
    vec2 size=parameters.xy;
    #ifdef SMOKE
      float puff=sin(seed*21.+age*6.);
      center.xz+=displacement;
      center+=vec3(age*13.*puff,age*128.,age*12.*cos(age*8.+seed*19.));
      size*=.42+age*1.7;
    #elif defined(MIST)
      center.x+=sin(seed*7.+clock*.11)*11.;
    #else
      center.y+=size.y*.34;
    #endif
    vec4 q=modelViewMatrix*vec4(center,1.);
    q.xy+=position.xy*size;
    haze=1.-exp(-pow(length(q.xyz)*density,2.));
    gl_Position=projectionMatrix*q;
  }`

const fragment=`
  uniform sampler2D flow;
  uniform float clock;
  uniform vec3 air;
  varying vec2 vUv;
  varying float seed;
  varying float age;
  varying float haze;
  float noise(vec2 p){return texture2D(flow,p).r;}
  void main() {
    vec2 p=vUv-vec2(.5);
    vec2 phase=vec2(seed*7.1,seed*5.9);
    vec3 rgb;
    float opacity;
    #if defined(SMOKE) || defined(MIST)
      float angle=seed*15.+clock*.14;
      vec2 q=mat2(cos(angle),sin(angle),-sin(angle),cos(angle))*p;
      float a=noise(q*.86+phase+vec2(.03,-.06)*clock);
      float b=noise(q*1.72+phase+a*.42-vec2(.02,.05)*clock);
      float cloud=.51-length(p)+.42*(a-.5)+.32*(b-.5);
      opacity=smoothstep(.07,.36,cloud)*(1.-smoothstep(.34,.5,length(p)));
      #ifdef MIST
        rgb=vec3(.88,.91,.92);
        opacity*=.67;
      #else
        float lighting=clamp(.13+b*.54+a*.25+q.y*.24-q.x*.28,0.,1.);
        rgb=mix(vec3(.054,.052,.049),vec3(.54,.56,.58),lighting*(.57+.6*age));
        opacity*=min(1.,age*14.+.1)*(1.-smoothstep(.49,1.,age))*.72;
      #endif
    #else
      float y=vUv.y;
      vec2 rise=vec2(p.x*.58,y*.87-clock*.52)+phase;
      float f=noise(rise);
      float b=noise(rise*2.3+vec2(f*.4,clock*.18));
      float tongue=p.x+(f-.5)*(.36+y*.43)+.09*sin(15.*seed+clock*3.5+y*4.)*y;
      float energy=.49-abs(tongue)*.94-y*.53+(f-.47)*.61+(b-.54)*.4;
      opacity=smoothstep(.0,.13,energy)*smoothstep(0.,.14,y)*(1.-smoothstep(.71,1.,y));
      opacity*=1.-smoothstep(.34,.5,abs(p.x));
      rgb=mix(vec3(.54,.023,.002),vec3(1.,.18,.004),smoothstep(.01,.22,energy));
      rgb=mix(rgb,vec3(1.,.78,.15),smoothstep(.21,.46,energy));
    #endif
    if(opacity<.007)discard;
    gl_FragColor=vec4(mix(rgb,air,haze),opacity);
    #include <colorspace_fragment>
  }`

export function createEffects(scene,random) {
  const clock={value:0}, flow={value:turbulence(random)}
  const breeze={value:new T.Vector2()}, density={value:scene.fog.density}, air={value:scene.fog.color}
  const offset={value:new T.Vector2()}
  const rain=showers(scene,random,clock,breeze,offset)
  const [x,z]=forestSite, y=height(x,z)
  const quad=new T.PlaneGeometry(1,1)
  function column(kind,count,create) {
    const geometry=new T.InstancedBufferGeometry()
    geometry.index=quad.index
    for(const key of ['position','uv'])geometry.setAttribute(key,quad.attributes[key])
    const origin=[],params=[]
    for(let i=0;i<count;i++) {
      const [dx,dy,dz,rate,w,h]=create(i)
      origin.push(dx,dy,dz,rate)
      params.push(w,h,i/count+random()*.011)
    }
    geometry.setAttribute('origin',new T.InstancedBufferAttribute(new Float32Array(origin),4))
    geometry.setAttribute('parameters',new T.InstancedBufferAttribute(new Float32Array(params),3))
    geometry.instanceCount=count
    const material=new T.ShaderMaterial({
      defines:{[kind]:1}, uniforms:{clock,flow,density,air}, vertexShader:vertex, fragmentShader:fragment,
      transparent:true,depthWrite:false
    })
    const group=new T.Group()
    const mesh=new T.Mesh(geometry,material)
    mesh.frustumCulled=false
    mesh.renderOrder=kind==='FLAME'?6:5
    group.add(mesh)
    group.position.set(x,y,z)
    group.visible=false
    scene.add(group)
    return group
  }
  const smoke=column('SMOKE',67,i=>{
    const a=i*2.39996,r=4+random()*8
    const w=22+random()*25
    return [r*Math.cos(a),random()*4,r*Math.sin(a),.057+.033*random(),w,w*(.86+.48*random())]
  })
  const puffs=smoke.children[0].geometry
  const drift=new T.InstancedBufferAttribute(new Float32Array(2*puffs.instanceCount),2)
  puffs.setAttribute('displacement',drift)
  const {parameters,origin}=puffs.attributes
  let emitting=false
  const fire=column('FLAME',54,i=>{
    const dx=i/53*55-27.5
    const dz=5*Math.sin(dx/6)+(random()-.5)*10
    return [dx,height(x+dx,z+dz)-y,dz,0,6+random()*9,8+random()*18]
  })
  // Keep the light count stable so triggering fire does not recompile every material mid-flight.
  const light=new T.PointLight(0xff5a12,0,53)
  light.position.set(x,y+7,z)
  scene.add(light)
  const sparks=new T.BufferGeometry()
  const coords=new Float32Array(270)
  sparks.setAttribute('position',new T.BufferAttribute(coords,3))
  const glow=new T.Points(sparks,new T.PointsMaterial({
    color:0xffbe44,size:.31,transparent:true,depthWrite:false,blending:T.AdditiveBlending
  }))
  glow.frustumCulled=false
  fire.add(glow)
  const mist=column('MIST',32,i=>[
    (random()-.5)*245,12+random()*44,(random()-.5)*160,0,65+random()*135,24+random()*35
  ])
  function animate(t,weather,wind,dt) {
    clock.value=t
    density.value=scene.fog.density
    breeze.value.set(wind.windX,wind.windZ)
    offset.value.set(wind.offsetX,wind.offsetZ)
    rain.visible=weather.rain>0
    // Keep already emitted puffs moving through a wind change, without teleporting.
    if (smoke.visible) {
      for(let i=0;i<drift.count;i++) {
        const rate=origin.getW(i),age=(parameters.getZ(i)+t*rate)%1
        const born=!emitting || age<dt*rate
        const motion=born ? age*(.36+.64*age)/rate : dt*(.36+1.28*age)
        drift.setXY(i,(born?0:drift.getX(i))+wind.windX*motion,(born?0:drift.getY(i))+wind.windZ*motion)
      }
      drift.needsUpdate=true
    }
    emitting=smoke.visible
    if (!fire.visible) { light.intensity=0; return }
    light.position.set(fire.position.x,fire.position.y+7,fire.position.z)
    light.intensity=930+120*Math.sin(t*5)+98*Math.cos(t*13)
    for(let i=0;i<90;i++){
      const u=(t*(.29+.025*(i%6))+i*.618)%1
      coords[3*i]=Math.sin(i*75)*22+u*u*wind.windX*1.3+Math.sin(i+t*2)
      coords[3*i+1]=2+u*(12+i%11)
      coords[3*i+2]=6*Math.sin(i*5)+u*u*wind.windZ*1.3
    }
    sparks.attributes.position.needsUpdate=true
  }
  return {smoke,fire,mist,animate}
}

// Tile the same field of raindrops around each camera in world coordinates.
function showers(scene,random,clock,breeze,offset) {
  const verts=new Float32Array(6400*6)
  for(let j=0;j<verts.length;j+=6) {
    for (let k=0;k<3;k++) verts[j+k]=verts[j+k+3]=random()*42
  }
  const geo=new T.BufferGeometry()
  geo.setAttribute('position',new T.BufferAttribute(verts,3))
  const rain=new T.LineSegments(geo,new T.ShaderMaterial({
    transparent:true,depthWrite:false,uniforms:{clock,breeze,offset},
    vertexShader:`
      uniform vec2 breeze,offset;
      uniform float clock;
      varying float alpha;
      void main(){
        vec3 velocity=vec3(breeze.x*.72,-12.-mod(position.x,6.),breeze.y*.72);
        vec3 travel=vec3(offset.x*.72,velocity.y*clock,offset.y*.72);
        vec3 q=mod(position+travel-cameraPosition+21.,42.)-21.;
        float tail=float(gl_VertexID%2);
        alpha=(1.-smoothstep(11.,21.,length(q)))*mix(.24,.018,tail);
        gl_Position=projectionMatrix*viewMatrix*vec4(cameraPosition+q-tail*.031*velocity,1.);
      }`,
    fragmentShader:`
      varying float alpha;
      void main(){ gl_FragColor=vec4(.81,.9,1.,alpha); }`
  }))
  rain.frustumCulled=false
  rain.renderOrder=12
  rain.visible=false
  scene.add(rain)
  return rain
}
