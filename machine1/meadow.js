import * as T from '/assets/three.module.js'
import {base, forestSite, halfExtent, villages} from '/assets/terrain.js'

// A tileable, multi-scale wind and vegetation field. The channels are also
// convenient as stable, low-cost bump inputs for water and the cloud layer.
export function fieldTexture() {
  const side=256
  const pixels=new Uint8Array(side*side*4)
  const noise=new Float32Array(side*side)
  let seed=71
  for(let i=0;i<noise.length;i++) {
    seed=(Math.imul(1664525,seed)+1013904223)>>>0
    noise[i]=seed/4294967296
  }
  function sample(x,y,n) {
    const u=Math.floor(x),v=Math.floor(y)
    const a=x-u,b=y-v
    const sx=a*a*(3-2*a),sy=b*b*(3-2*b)
    const i=u%n,j=(u+1)%n,k=(v%n)*side,l=((v+1)%n)*side
    return ((1-sx)*noise[k+i]+sx*noise[k+j])*(1-sy)+((1-sx)*noise[l+i]+sx*noise[l+j])*sy
  }
  for(let y=0;y<side;y++) for(let x=0;x<side;x++) {
    const k=y*side+x
    let sum=0
    for(let n=4;n<=128;n*=2) sum+=sample(x*n/side,y*n/side,n)*Math.pow(4/n,.78)
    pixels[k*4]=Math.min(255,Math.max(0,Math.round(214*sum-119)))
    pixels[k*4+1]=Math.round(255*sample(x*.25,y*.25,64))
    pixels[k*4+2]=Math.round(255*noise[k])
    // Directional dark roots with a thin sunlit edge, prefiltered by mipmaps
    // to replace individual blades smoothly once they are smaller than a pixel.
    const tuft=sample(x*.5,y*.25,64)
    const next=sample((x+1)*.5,y*.25,64)
    pixels[k*4+3]=Math.round(255*Math.max(0,Math.min(1,.5+.95*(next-tuft)+.22*(tuft-.5))))
  }
  const map=new T.DataTexture(pixels,side,side)
  map.wrapS=map.wrapT=T.RepeatWrapping
  map.magFilter=T.LinearFilter
  map.minFilter=T.LinearMipmapLinearFilter
  map.generateMipmaps=true
  map.needsUpdate=true
  return map
}

const vertex=`
  attribute vec4 seed;
  uniform sampler2D relief, field, valley;
  uniform vec4 valleyBox;
  uniform bool slide;
  uniform vec2 wind, station, burn;
  uniform vec3 villages[4];
  uniform float clock, area, extent, mode;
  uniform bool fire;
  varying vec2 tc;
  varying vec4 pigment;
  void main() {
    // Repeat a fixed distribution around every camera. An instance wraps only
    // outside the transparent rim, so the blades stay anchored in world space.
    vec2 p=seed.xy*area;
    p+=area*floor(.5+(cameraPosition.xz-p)/area);
    float r=length(cameraPosition.xz-p);
    gl_Position=vec4(2.,2.,2.,1.);
    if (r>area*.49 || max(abs(p.x),abs(p.y))>=extent) return;
    if (all(lessThan(abs(p-station),vec2(24.3,14.5)))) return;
    float z=p.y-516.;
    float road=145.+68.*sin(z/152.)+25.*sin(z/58.)-16.*exp(-z*z/4356.);
    if(abs(p.x-road)<5.9) return;
    vec2 localUV=(p-valleyBox.xy)/valleyBox.zw;
    if(all(greaterThanEqual(localUV,vec2(0.))) && all(lessThanEqual(localUV,vec2(1.)))) {
      vec4 site=texture2D(valley,localUV);
      if(site.b>.2 || (slide && site.r>.24)) return;
    }
    for (int i=0;i<4;i++) {
      if (length(p-villages[i].xy)<villages[i].z) return;
    }
    if(fire && length((p-burn)*vec2(.47,1.))<18.) return;
    // Triangular interpolation matches the same grid diagonals as the terrain.
    vec2 grid=(p+extent)*.1;
    vec2 f=fract(grid);
    ivec2 a=ivec2(grid);
    vec2 ab=texelFetch(relief,a+ivec2(1,0),0).rg;
    vec2 ba=texelFetch(relief,a+ivec2(0,1),0).rg;
    vec2 data;
    if(f.x+f.y<1.) {
      data=texelFetch(relief,a,0).rg*(1.-f.x-f.y)+ab*f.x+ba*f.y;
    } else {
      data=texelFetch(relief,a+ivec2(1),0).rg*(f.x+f.y-1.)+ab*(1.-f.y)+ba*(1.-f.x);
    }
    if(data.x<.85 || data.x>425. || data.y<.84) return;
    vec3 growthMap=texture2D(field,p/175.).rgb;
    float growth=mix(growthMap.r,growthMap.g,.34);
    vec3 root=vec3(p.x,data.x,p.y);
    float d=length(root-cameraPosition);
    float coverage=1.-smoothstep(area*.27,area*.49,r);
    float viewDown=clamp((cameraPosition.y-data.x)/max(d,1.),0.,1.);
    if(mode>0.) coverage*=smoothstep(9.,29.,d)*(1.-smoothstep(28.,116.,d));
    else coverage*=1.-smoothstep(17.,52.,d);
    coverage*=smoothstep(.08,.58,growth+.22*seed.w)*(1.-.67*viewDown);
    if(coverage<.045) return;
    float size=(.55+seed.z*.8)*(.66+.72*growth);
    size*=mode==0. ? 1.06 : 1.46;
    float kind=seed.w<.38 ? 0. : seed.w<.75 ? 1. : seed.w<.87 ? 2. : 3.;
    tc=vec2((kind+.015+uv.x*.97)*.25,uv.y);
    float sway=sin(dot(p,vec2(.42,.23))-clock*2.3+2.*growth);
    vec3 right=vec3(viewMatrix[0][0],viewMatrix[1][0],viewMatrix[2][0]);
    vec3 eyeUp=vec3(viewMatrix[0][1],viewMatrix[1][1],viewMatrix[2][1]);
    vec3 up=mix(vec3(0.,1.,0.),eyeUp,smoothstep(.25,1.,viewDown));
    vec2 blade=vec2((uv.x-.5)*(.95+.43*seed.z),uv.y-.095);
    float turn=(seed.w-.5)*(.36+1.38*viewDown);
    blade=mat2(cos(turn),-sin(turn),sin(turn),cos(turn))*blade;
    vec3 pos=root+size*(right*blade.x+up*blade.y);
    pos.xz+=wind*size*(.012+.008*sway)*uv.y*uv.y;
    vec3 tint=mix(vec3(.86,1.13,.82),vec3(1.39,1.42,1.02),growth);
    pigment=vec4(tint*(.82+.83*uv.y),coverage*mix(1.26,1.,smoothstep(16.,52.,d)));
    gl_Position=projectionMatrix*viewMatrix*vec4(pos,1.);
  }`

const fragment=`
  uniform sampler2D atlas;
  uniform float daylight;
  varying vec2 tc;
  varying vec4 pigment;
  void main() {
    vec4 tuft=texture2D(atlas,tc);
    float alpha=min(1.,smoothstep(.025,.19,tc.y)*smoothstep(.015,.45,tuft.a)*pigment.a);
    if(alpha<.024) discard;
    vec3 albedo=tuft.rgb*1.24+vec3(.035,.047,.013);
    gl_FragColor=vec4(albedo*pigment.rgb*daylight,alpha);
    #include <colorspace_fragment>
  }`

export function meadow(scene,ground,atlas,relief) {
  const quad=new T.PlaneGeometry()
  const groups=[]
  for(const [mode,area,count] of [[0,95,14000],[1,232,13500]]) {
    let seed=478+mode
    const seeds=new Float32Array(4*count)
    for(let i=0;i<seeds.length;i++) {
      seed=(Math.imul(seed,1664525)+1013904223)>>>0
      seeds[i]=seed/4294967296
    }
    const geo=new T.InstancedBufferGeometry()
    geo.index=quad.index
    geo.setAttribute('position',quad.attributes.position)
    geo.setAttribute('uv',quad.attributes.uv)
    geo.setAttribute('seed',new T.InstancedBufferAttribute(seeds,4))
    geo.instanceCount=count
    const uniforms={
      valley:ground.valley,valleyBox:ground.valleyBox,slide:ground.slide,
      field:ground.field,wind:ground.wind,daylight:ground.daylight,clock:ground.clock,fire:ground.activeFire,
      burn:{value:new T.Vector2(...forestSite)},atlas:{value:atlas},relief:{value:relief},mode:{value:mode},
      area:{value:area},extent:{value:halfExtent},station:{value:new T.Vector2(...base)},
      villages:{value:villages.map(v=>new T.Vector3(v.x,v.z,v.r+1))}
    }
    const clumps=new T.Mesh(geo,new T.ShaderMaterial({uniforms,vertexShader:vertex,fragmentShader:fragment,transparent:true,depthWrite:false}))
    clumps.frustumCulled=false
    clumps.matrixAutoUpdate=false
    scene.add(clumps)
    groups.push({clumps,count})
  }
  return (stream,altitude)=>{
    const [close,far]=groups
    close.clumps.visible=altitude<67
    far.clumps.visible=altitude<157
    for(const {clumps,count} of groups) clumps.geometry.instanceCount=stream?Math.floor(count*.56):count
  }
}
