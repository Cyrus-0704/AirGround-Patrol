import * as T from '/assets/three.module.js'
import {halfExtent, villages,base,gridYard} from '/assets/terrain.js'
import {nearestStation,depot} from '/assets/stations.js'
import {firePad} from './helicopter.js'
import {roverStations} from '/assets/fleet.js'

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

// The distance material resolves a carpet of angled blades rather than a
// flat enlargement of the aerial colour map. Prefilter it once at startup.
export function turfTexture() {
  const n=512, texels=new Uint8Array(n*n).fill(112)
  let s=5709
  function fraction(){s=(Math.imul(s,1664525)+1013904223)>>>0;return s/4294967296}
  for(let k=0;k<31000;k++){
    const x=fraction()*n,y=fraction()*n,a=fraction()*Math.PI*2
    const dx=Math.cos(a),dy=Math.sin(a),length=4+12*fraction()
    const light=92+fraction()*154
    for(let j=0;j<length;j++){
      const t=j/length,bend=t*t*1.7
      const col=Math.floor(x+dx*j+dy*bend)&(n-1)
      const row=Math.floor(y+dy*j-dx*bend)&(n-1)
      texels[row*n+col]=Math.min(255,light*(.34+.84*t))
    }
  }
  const map=new T.DataTexture(texels,n,n,T.RedFormat)
  map.wrapS=map.wrapT=T.RepeatWrapping
  map.magFilter=T.LinearFilter
  map.minFilter=T.LinearMipmapLinearFilter
  map.anisotropy=4
  map.generateMipmaps=map.needsUpdate=true
  return map
}

const vertex=`
  attribute vec4 seed;
  uniform sampler2D relief, field, valley, shade;
  uniform vec4 valleyBox;
  uniform bool slide, fire;
  uniform vec2 wind, station, apron, burn, garage;
  uniform vec3 villages[4];
  uniform float clock, area, extent, mode, daylight, rain, overcast;
  varying vec3 pigment;
  varying float edge;

  void main() {
    // Wrap only the invisible outer edge of a world-aligned patch. Changing
    // cameras neither rotates the leaves nor moves their roots.
    vec2 centre=cameraPosition.xz-vec2(viewMatrix[0][2],viewMatrix[2][2])*(.23*area);
    vec2 p=seed.xy*area;
    p+=area*floor(.5+(centre-p)/area);
    float j=position.z;
    float variety=fract(seed.w+(.23+.31*seed.z)*j);
    float angle=6.28318*variety+.53*seed.z;
    vec2 outwards=vec2(cos(angle),sin(angle));
    p+=outwards*(.018+.04*seed.z+.038*mode);
    float r=max(abs(p.x-centre.x),abs(p.y-centre.y));
    gl_Position=vec4(2.,2.,2.,1.);
    if(r>area*.49 || max(abs(p.x),abs(p.y))>=extent) return;
    if(all(lessThan(abs(p-station),apron))) return;
    if(distance(p,vec2(${firePad.join(',')}))<9.3) return;
    if(all(lessThan(abs(p-garage+vec2(1.,-.38)),vec2(3.89,3.32)))) return;
    if(all(lessThan(abs(p-vec2(${gridYard.join(',')})),vec2(25.9,18.4)))) return;
    if(all(lessThan(abs(p-vec2(${base[0]+depot.parking[0]},${base[1]+depot.parking[1]})),vec2(5.3,4.3)))) return;
    float z=p.y-516.;
    float road=145.+68.*sin(z/152.)+25.*sin(z/58.)-24.*exp(-z*z/4356.);
    if(abs(p.x-road)<5.8) return;
    vec2 localUV=(p-valleyBox.xy)/valleyBox.zw;
    if(all(greaterThanEqual(localUV,vec2(0.))) && all(lessThanEqual(localUV,vec2(1.)))) {
      vec4 site=texture2D(valley,localUV);
      if(site.b>.2 || (slide && site.r>.24)) return;
    }
    for (int i=0;i<4;i++) if(length(p-villages[i].xy)<villages[i].z) return;
    if(fire && length((p-burn)*vec2(.81,1.))<16.) return;

    // Barycentric interpolation on the actual 10 m terrain triangles.
    vec2 grid=(p+extent)*.1;
    vec2 f=fract(grid);
    ivec2 a=ivec2(grid);
    vec2 ab=texelFetch(relief,a+ivec2(1,0),0).rg;
    vec2 ba=texelFetch(relief,a+ivec2(0,1),0).rg;
    vec2 data;
    if(f.x+f.y<1.) data=texelFetch(relief,a,0).rg*(1.-f.x-f.y)+ab*f.x+ba*f.y;
    else data=texelFetch(relief,a+ivec2(1),0).rg*(f.x+f.y-1.)+ab*(1.-f.y)+ba*(1.-f.x);
    if(data.x<1.15 || data.x>475. || data.y<.84) return;
    vec3 root=vec3(p.x,data.x-.012,p.y);
    vec4 eye=viewMatrix*vec4(root,1.);
    if(eye.z>.55 || abs(eye.x)*projectionMatrix[0][0]>-eye.z+1.65 ||
        abs(eye.y)*projectionMatrix[1][1]>-eye.z+2.) return;
    float d=length(eye.xyz);
    float fade=(1.-smoothstep(.32,.49,r/area))*(1.-smoothstep(.46,.71,d/area));
    if(mode>0.) fade*=smoothstep(3.5,7.,d);
    vec3 fieldVal=texture2D(field,p/103.).rgb;
    float growth=.47*fieldVal.r+.36*fieldVal.g+.17*texture2D(field,p/22.).g;
    float coverage=smoothstep(.01,.43,growth+.18*seed.z)*fade;
    if(coverage<.06) return;

    float h=position.y, side=position.x;
    float dry=1.-smoothstep(.14,.65,growth+.17*(variety-.5));
    float size=fract(seed.z+.337*j);
    float stalk=step(.948,seed.w)*step(j,.1);
    float blade=(.105+.16*size+.10*growth+.088*stalk)*coverage;
    float width=(.0055+.005*variety+.006*mode)*(1.-.69*h)*(1.-.5*stalk);
    vec2 axis=vec2(-outwards.y,outwards.x);
    float wave=.74+.19*sin(dot(p,vec2(.57,.23))-clock*2.34)+
      .09*sin(p.x*1.62-p.y*.84-clock*3.17+seed.y);
    vec2 lean=outwards*(.15+.76*variety)*(1.-.58*stalk)+wind*.029*wave;
    float bend=h*h*(.53+.47*h);
    vec3 pos=root;
    pos.xz+=lean*blade*bend+axis*width*side;
    pos.y+=blade*(h-.26*bend*min(1.,dot(lean,lean)));
    float lit=.5+.5*dot(outwards,vec2(-.83,-.56));
    float canopy=texture2D(shade,p/6600.+.5).r;
    vec3 leaf=mix(vec3(.078,.202,.042),vec3(.247,.221,.063),dry);
    leaf=mix(leaf,vec3(.43,.328,.122),.81*stalk);
    vec3 top=mix(leaf*1.64,vec3(.53,.49,.131),.18+dry*.45);
    vec3 color=mix(leaf*.32,top,h*(1.34-.34*h));
    color*=.60+.57*seed.z+.26*variety;
    color*=.73+lit*.58*(1.-.66*overcast)+.085*side;
    color=mix(color,leaf*1.24,smoothstep(6.,29.,d)*.88);
    pigment=color*daylight*(1.-canopy*.65)*(1.-.22*rain);
    edge=side;
    gl_Position=projectionMatrix*viewMatrix*vec4(pos,1.);
  }`

const fragment=`
  varying vec3 pigment;
  varying float edge;
  void main() {
    gl_FragColor=vec4(pigment*(1.+.16*smoothstep(.76,1.,abs(edge))),1.);
    #include <colorspace_fragment>
  }`

// Each seed sprouts a fan of actual bent, tapered ribbons. The outer band
// uses one less segment per leaf. Both bands end before the patch repeats.
function tuftPatch(blades,steps,count,mode) {
  const xyz=[],tri=[]
  for(let j=0;j<blades;j++) {
    let k=xyz.length/3
    for(let i=0;i<steps;i++,k+=2) {
      xyz.push(-1,i/steps,j,1,i/steps,j)
      tri.push(k,k+1,k+2)
      if(i<steps-1)tri.push(k+2,k+1,k+3)
    }
    xyz.push(0,1,j)
  }
  let value=478+mode
  const seeds=new Float32Array(4*count)
  for(let i=0;i<seeds.length;i++) {
    value=(Math.imul(value,1664525)+1013904223)>>>0
    seeds[i]=value/4294967296
  }
  const g=new T.InstancedBufferGeometry()
  g.setIndex(tri)
  g.setAttribute('position',new T.Float32BufferAttribute(xyz,3))
  g.setAttribute('seed',new T.InstancedBufferAttribute(seeds,4))
  return g
}

export function meadow(scene,ground,relief) {
  const uniforms={
    valley:ground.valley,valleyBox:ground.valleyBox,slide:ground.slide,shade:ground.shade,
    field:ground.field,wind:ground.wind,daylight:ground.daylight,clock:ground.clock,fire:ground.activeFire,
    rain:ground.rain,overcast:ground.overcast,burn:ground.fireSite,relief:{value:relief},
    extent:{value:halfExtent},station:{value:new T.Vector2()},apron:{value:new T.Vector2()},garage:{value:new T.Vector2()},
    villages:{value:villages.map(v=>new T.Vector3(v.x,v.z,v.r+1))}
  }
  const patches=[]
  for(const [mode,area,count] of [[0,15,22500],[1,42,21700]]) {
    const material=new T.ShaderMaterial({
      uniforms:{...uniforms,mode:{value:mode},area:{value:area}},
      vertexShader:vertex,fragmentShader:fragment,side:T.DoubleSide
    })
    const geo=tuftPatch(mode?4:3,mode?2:3,count,mode)
    const mesh=new T.Mesh(geo,material)
    mesh.frustumCulled=false
    mesh.matrixAutoUpdate=false
    scene.add(mesh)
    patches.push({mesh,area,count})
  }
  return (stream,eye,altitude)=>{
    if(altitude<35) {
      const pad=nearestStation(eye.x,eye.z)
      uniforms.station.value.set(pad.x,pad.z)
      uniforms.apron.value.set(pad.size[0]*.5+.9,pad.size[1]*.5+1.7)
      const d=p=>(p.x-eye.x)**2+(p.z-eye.z)**2
      const garage=roverStations.reduce((a,b)=>d(a)<d(b)?a:b)
      uniforms.garage.value.set(garage.x,garage.z)
    }
    for(const {mesh,area,count} of patches) {
      mesh.visible=altitude<area*.76
      mesh.geometry.instanceCount=stream?Math.floor(.79*count):count
    }
  }
}
