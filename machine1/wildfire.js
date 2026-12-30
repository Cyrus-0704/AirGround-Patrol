import * as T from '/assets/three.module.js'
import {forestSite,height,waterDistance,towerX} from '/assets/terrain.js'

// A bounded flame volume, evaluated in metres from any camera direction.
// The lower edge follows a local heightfield. Turbulence travels upward, while
// the column leans downwind and its luminous area contracts during a drop.
export function flameVolume(flow,clock,density,air) {
  const ground=new T.DataTexture(new Float32Array(32*32),32,32,T.RedFormat,T.FloatType)
  const uniforms={flow,clock,density,air,ground:{value:ground},
    source:{value:new T.Vector3()},heat:{value:1},wind:{value:new T.Vector2()}}
  const material=new T.ShaderMaterial({
    uniforms,transparent:true,depthWrite:false,side:T.BackSide,
    vertexShader:`
      varying vec3 world;
      void main(){
        vec4 pos=modelMatrix*vec4(position,1.);
        world=pos.xyz;
        gl_Position=projectionMatrix*viewMatrix*pos;
      }`,
    fragmentShader:`
      uniform mat4 projectionMatrix;
      uniform vec3 source,air;
      uniform float heat,clock,density;
      uniform sampler2D flow,ground;
      uniform vec2 wind;
      varying vec3 world;
      float noise(vec2 p){return texture2D(flow,p).r;}
      void main(){
        vec3 ray=normalize(world-cameraPosition);
        vec3 eye=cameraPosition-source-vec3(0.,12.,0.);
        vec3 extent=vec3(30.,18.,27.);
        vec3 nearFace=(-extent-eye)/ray, farFace=(extent-eye)/ray;
        vec3 lo=min(nearFace,farFace), hi=max(nearFace,farFace);
        float first=max(0.,max(lo.x,max(lo.y,lo.z)));
        float last=min(hi.x,min(hi.y,hi.z));
        if(last<=first)discard;
        float ds=(last-first)/36.;
        float d=first+ds*(.42+.17*fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.00584)))));
        vec4 acc=vec4(0.);
        float surfaceDepth=last;
        for(int i=0;i<36;i++){
          vec3 p=eye+ray*d+vec3(0.,12.,0.);
          d+=ds;
          vec2 uv=p.xz/vec2(60.,54.)+.5;
          float y=p.y-texture2D(ground,uv).r;
          if(y<-.6)continue;
          float t=y/(23.*heat+1.);
          if(t>1.18)continue;
          vec2 site=p.xz-wind*max(y,0.)*.021;
          float dist=length(site*vec2(.065,.091))/max(.15,sqrt(heat));
          if(dist>1.45)continue;
          vec2 v=site*.061+vec2(clock*.11,-clock*.64)+y*vec2(.027,.058);
          float curl=noise(v*.53+site.yx*.018);
          float surface=noise(site*.052+curl*.36+vec2(.06,-.035)*clock);
          float flame=noise(v+curl*.53)*.58+noise(v*2.61+surface*.41)*.31+noise(v*5.7)*.11;
          // Separate persistent fuel patches from much faster vertical eddies.
          float fuel=noise(site*.104+vec2(.003,-.001)*clock);
          float tongues=noise(site*.245+y*.021+vec2(curl*.18,clock*.034));
          float plume=.72-dist*.45-t*.78+(surface-.5)*.61+(flame-.5)*1.27+
            (fuel-.49)*1.03+(tongues-.48)*.68;
          float confine=1.-smoothstep(.55,1.3,dist);
          float alpha=confine*smoothstep(.14,.54,plume)*smoothstep(-.55,.52,y);
          alpha=(1.-exp(-alpha*ds*.68))*(1.-smoothstep(.74,1.13,t));
          float f=clamp((plume-.09)*1.55,0.,1.);
          vec3 fire=mix(vec3(.94,.014,.001),vec3(1.9,.27,.006),smoothstep(.03,.44,f));
          fire=mix(fire,vec3(2.5,1.23,.13),smoothstep(.43,.88,f));
          fire=mix(fire,vec3(2.5,2.02,.93),smoothstep(.87,1.,f)*.53);
          if(alpha>.035)surfaceDepth=min(surfaceDepth,d-ds);
          acc.rgb+=(1.-acc.a)*fire*alpha;
          acc.a+=(1.-acc.a)*alpha;
          if(acc.a>.985)break;
        }
        if(acc.a<.018)discard;
        // Test against the first luminous sample, not the back of the box
        // (which is frequently below the terrain from an aerial camera).
        vec4 clip=projectionMatrix*viewMatrix*vec4(cameraPosition+ray*surfaceDepth,1.);
        gl_FragDepth=.5+.5*clip.z/clip.w;
        float mist=1.-exp(-pow(first*density,2.));
        gl_FragColor=vec4(mix(acc.rgb/acc.a,air,mist),acc.a);
        #include <colorspace_fragment>
      }`
  })
  const box=new T.Mesh(new T.BoxGeometry(60,36,54),material)
  box.position.y=12
  box.renderOrder=4
  function move(x,z){
    const y=height(x,z)
    uniforms.source.value.set(x,y,z)
    for(let j=0;j<32;j++) for(let i=0;i<32;i++)
      ground.image.data[j*32+i]=height(x+((i+.5)/32-.5)*60,z+((j+.5)/32-.5)*54)-y
    ground.needsUpdate=true
  }
  move(...forestSite)
  return {box,move,uniforms}
}

export function strikeSite(random=Math.random) {
  for(let i=0;i<16;i++) {
    const x=forestSite[0]+random()*144-72,z=forestSite[1]+random()*144-72
    if(waterDistance(x,z)>48 && Math.abs(x-towerX(z))>45) return [x,z]
  }
  return [...forestSite]
}

// Branching paths are generated once per discharge. The same geometry is
// re-used for the core and its soft halo in every camera.
export function thunder(scene) {
  const bolt=new T.Group()
  const light=new T.PointLight(0xd3e5ff,0,420)
  const reduced=globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  scene.add(bolt,light)
  const core=new T.MeshBasicMaterial({color:0xf5fbff,transparent:true,depthWrite:false,blending:T.AdditiveBlending})
  const halo=new T.MeshBasicMaterial({color:0x79a9ff,transparent:true,depthWrite:false,blending:T.AdditiveBlending})
  function discharge(x,z) {
    for(const mesh of bolt.children) mesh.geometry.dispose()
    bolt.clear()
    const foot=new T.Vector3(x,height(x,z),z)
    light.position.copy(foot).y+=28
    const path=[foot]
    for(let i=1;i<=28;i++) {
      const last=path.at(-1), w=3+Math.min(i,8)*1.8
      path.push(last.clone().add(new T.Vector3((Math.random()-.43)*w,4+Math.random()*10,(Math.random()-.5)*w)))
    }
    function branch(line,r) {
      const curve=new T.CatmullRomCurve3(line,false,'catmullrom',.05)
      for(const [mat,width] of [[core,r],[halo,r*4.4]]) {
        const mesh=new T.Mesh(new T.TubeGeometry(curve,line.length*2,width,4,false),mat)
        mesh.renderOrder=9
        bolt.add(mesh)
      }
    }
    branch(path,.37)
    for(let k=6;k<28;k+=3) {
      const line=[path[k]],angle=Math.random()*6.28
      for(let j=0;j<6;j++) line.push(line.at(-1).clone().add(new T.Vector3(
        Math.cos(angle)*7+Math.random()*7-3.5,-Math.random()*9,Math.sin(angle)*7+Math.random()*7-3.5)))
      branch(line,.13)
    }
  }
  let elapsed=0, next=6, first=true, age=2
  function update(dt,weather,canIgnite,ignite,onStrike) {
    if(weather.preset!=='rain') {
      elapsed=0;next=5;first=true;age=2
    } else {
      elapsed+=dt
      if(elapsed>=next) {
        if(first && canIgnite) {
          const [x,z]=strikeSite()
          discharge(x,z)
          ignite(x,z)
        } else {
          discharge(800+Math.random()*1100,-1500+Math.random()*700)
        }
        onStrike?.(light.position)
        age=0
        first=false
        next=elapsed+13+Math.random()*19
      }
    }
    age+=dt
    const intensity=Math.max(0,1-age/.84)
    bolt.visible=intensity>0
    core.opacity=Math.sqrt(intensity)
    halo.opacity=.21*intensity
    const flash=intensity*intensity*(reduced?.09:.83)
    light.intensity=flash*170000
    return flash
  }
  return {update}
}
