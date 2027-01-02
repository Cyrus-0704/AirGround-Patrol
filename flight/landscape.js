import * as T from '/assets/three.module.js'
import {HDRLoader} from '/assets/HDRLoader.js'
import {base, height, clearing, waterDistance, roadX, towerX, villages, halfExtent, debrisDepth, slideZ, slideArea, laneX, towers, forestSite,gridYard} from '/assets/terrain.js'
import {river} from './river.js'
import {solidTrees,lodNoise} from './trees.js'
import {mapTrees} from './ground-path.js'
import {depot} from '/assets/stations.js'
import {fieldTexture, turfTexture, meadow} from './meadow.js'

const textureLoader = new T.TextureLoader()
export function surface(file, repeat = true) {
  const tex = textureLoader.load('/assets/nature/' + file)
  tex.colorSpace = T.SRGBColorSpace
  tex.anisotropy = 4
  if (repeat) tex.wrapS = tex.wrapT = T.RepeatWrapping
  return tex
}

// Both the sky dome and the water evaluate the same moving cloud field.
const skyShader=`
uniform sampler2D skyMap,field;
uniform float overcast,rain,clock,density,flash;
uniform vec2 offset;
uniform vec3 air;
uniform bool loaded;
vec3 skyColor(vec3 d) {
  vec2 uv=vec2(fract(atan(d.z,d.x)*0.159155+.37),asin(clamp(d.y,0.,1.))*.31831+.5);
  vec3 light=texture2D(skyMap,uv).rgb;
  vec2 drift=(offset+vec2(.32,-.22)*clock)*.00034;
  vec2 skyPlane=d.xz*.23/max(.09,d.y+.05)-drift;
  float cloud=texture2D(field,skyPlane).r*.75+texture2D(field,skyPlane*2.86+drift*.3).r*.25;
  float veil=smoothstep(.82-overcast*.83,1.1-overcast*.91,cloud);
  vec3 cloudLight=mix(vec3(.97,.985,1.),vec3(.24,.31,.39),clamp(rain*.63+overcast*.35+cloud*.22,0.,1.));
  vec3 zenith=loaded?vec3(1.)-exp(-light*1.54):vec3(.12,.38,.65);
  zenith=mix(zenith,cloudLight,veil);
  float clearSky=1.-smoothstep(.08,.62,overcast);
  float sun=max(0.,dot(d,normalize(vec3(-.62,.92,-.41))));
  zenith=mix(zenith,mix(vec3(.46,.76,1.),vec3(.055,.32,.82),sqrt(max(d.y,0.))),.48*clearSky*(1.-veil));
  zenith+=vec3(1.,.87,.61)*clearSky*(.35*pow(sun,22.)+.7*pow(sun,240.)+2.*smoothstep(.9998,.99996,sun));
  if (rain>0.) {
    // Two cloud decks travel at different speeds beneath the storm front.
    vec2 q=skyPlane+vec2(.09,.035)*clock*.13;
    float storm=.49*texture2D(field,q*.82).r+.29*texture2D(field,q*1.91+drift).r
               +.16*texture2D(field,q*4.3-drift*2.).r+.06*texture2D(field,q*9.).r;
    float soft=smoothstep(.19,.82,storm);
    vec3 clouds=mix(vec3(.035,.054,.085),vec3(.39,.455,.53),soft);
    clouds*=1.-.44*smoothstep(.13,.9,d.y);
    zenith=mix(zenith,clouds+flash*vec3(.71,.82,1.)*(.4+soft),rain);
  }
  float haze=clamp(.13+density*114.,.15,.65);
  return mix(air,zenith,smoothstep(-.022,haze,d.y)*(1.-rain*.3));
}`

function sky(scene,atmosphere) {
  const shader = new T.ShaderMaterial({
    side:T.BackSide, depthWrite:false, fog:false,
    uniforms:{...atmosphere,skyMap:{value:null},loaded:{value:false}},
    vertexShader:`
      varying vec3 ray;
      void main(){
        ray=position;
        vec4 clip=projectionMatrix*vec4(mat3(viewMatrix)*position,1.);
        gl_Position=clip.xyww;
      }`,
    fragmentShader:`
      ${skyShader}
      varying vec3 ray;
      void main() {
        gl_FragColor=vec4(skyColor(normalize(ray)),1.);
        #include <colorspace_fragment>
      }`
  })
  new HDRLoader().load('/assets/nature/sky.hdr', map => {
    map.mapping=T.EquirectangularReflectionMapping
    scene.environment=map
    scene.environmentIntensity=.4
    shader.uniforms.skyMap.value=map
    shader.uniforms.loaded.value=true
  })
  const dome = new T.Mesh(new T.SphereGeometry(1,32,18),shader)
  dome.frustumCulled=false
  dome.renderOrder=10
  scene.add(dome)
  return dome
}

// One mask drapes on the terrain itself, including across changes of mesh resolution.
function valleyMask() {
  const [left,top,w,h]=slideArea
  const pixels=new Uint8Array(w*h*4)
  for(let j=0;j<h;j++){
    const z=top+j+.5,road=laneX(z)
    for(let i=0;i<w;i++) {
      const x=left+i+.5, k=(j*w+i)*4
      const deposit=debrisDepth(x,z)
      pixels[k]=255*T.MathUtils.smoothstep(deposit,-2,3)
      if(deposit>-2) {
        const s=z-slideZ(x)
        const fan=T.MathUtils.smoothstep(x,-1210,-990)
        const groove=Math.min(Math.abs(s-4*Math.sin(x*.09)),
          Math.abs(s+fan*(35+6*Math.cos(x*.08))),Math.abs(s-fan*29-5*Math.cos(x*.06)))
        pixels[k+1]=255*(1-T.MathUtils.smoothstep(groove,2,8+fan*4))
        pixels[k+3]=255*fan
      }
      if(z>=1010 && z<=1810) pixels[k+2]=255*(1-T.MathUtils.smoothstep(Math.abs(x-road),3,4.5))
    }
  }
  const map=new T.DataTexture(pixels,w,h)
  map.magFilter=T.LinearFilter
  map.minFilter=T.LinearMipmapLinearFilter
  map.generateMipmaps=true
  map.needsUpdate=true
  return map
}

// A 6 km patrol area surrounded by distant ridges. Each terrain patch is culled independently.
function terrain(scene,atmosphere) {
  const uniforms = {
    ...atmosphere,
    meadow:{value:surface('aerial_grass_rock.jpg')},
    fibres:{value:turfTexture()},
    needles:{value:surface('forest_floor.jpg')},
    rock:{value:surface('rock_face_03.jpg')},
    asphalt:{value:surface('asphalt_02.jpg')},
    shade:{value:null},
    valley:{value:valleyMask()},valleyBox:{value:new T.Vector4(...slideArea)},slide:{value:false},
    activeFire:{value:false},heat:{value:0},fireSite:{value:new T.Vector2(...forestSite)},
    stream:{value:false}
  }
  const material=new T.ShaderMaterial({
    uniforms,
    vertexShader:`
      varying vec3 pos;
      varying vec3 n;
      void main() {
        pos=position;
        n=normal;
        gl_Position=projectionMatrix*viewMatrix*vec4(pos,1.);
      }`,
    fragmentShader:`
      uniform sampler2D meadow,fibres,needles,rock,asphalt,shade,field,valley;
      uniform vec4 valleyBox;
      uniform bool slide;
      uniform vec3 air;
      uniform float density,heat,daylight,clock,rain,overcast;
      uniform vec2 offset;
      uniform bool stream;
      uniform vec2 fireSite;
      uniform bool activeFire;
      varying vec3 pos;
      varying vec3 n;
      void main() {
        vec2 p=pos.xz;
        float dist=length(cameraPosition-pos);
        float slope=1.-clamp(n.y,0.,1.);
        vec3 biomes=texture2D(field,p/476.).rgb;
        float variation=biomes.r;
        float coverage=texture2D(shade,p/6600.+.5).r;
        // A wet-green river fringe, silver grass on dry slopes, and small
        // continuous root shadows carry the detail beyond the individual blades.
        vec2 warp=vec2(biomes.g,variation)-.5;
        vec3 grass=texture2D(meadow,(p+warp*2.8)/38.).rgb;
        vec4 bunches=texture2D(field,(p.yx+warp*5.)/173.);
        vec2 grainUV=mat2(.79,.61,-.61,.79)*p+7.8*bunches.rg;
        vec4 tufts=texture2D(field,grainUV/78.);
        float blades=.42*bunches.g+.25*biomes.g+.33*tufts.g;
        float wet=1.-smoothstep(3.,16.,pos.y);
        float lush=smoothstep(.15,.87,variation*.45+blades*.37+.18*tufts.r+.11*wet);
        vec3 turf=mix(vec3(.157,.162,.044),vec3(.045,.122,.032),lush);
        float bladesLight=(tufts.a-.5)*.64+(tufts.b-.5)*.17+(bunches.a-.5)*.29;
        float hummocks=.79+.35*tufts.g+.13*(bunches.r-.5)+bladesLight;
        vec3 ground=turf*(.57+grass.g*2.82+blades*.32)*hummocks;
        if(dist<92.) {
          vec2 uv=mat2(.87,-.493,.493,.87)*p+.17*tufts.rg;
          float fine=texture2D(fibres,p/4.8).r;
          float coarse=texture2D(fibres,uv/14.6).r;
          float moss=texture2D(field,p/21.).g;
          float detail=1.-smoothstep(35.,92.,dist);
          ground*=1.+detail*(1.46*(fine-.45)+1.13*(coarse-.45)+.43*(moss-.5));
          ground=mix(ground,ground*vec3(.48,.55,.34),1.-smoothstep(2.,13.,dist));
        }
        vec3 grit=texture2D(needles,p/12.).rgb;
        ground=mix(ground,grit*vec3(.71,.91,.72),.088+.38*coverage);
        vec3 stone=texture2D(rock,p/32.+vec2(pos.y*.014)).rgb;
        float crag=smoothstep(.079,.38,slope+.00032*max(0.,pos.y-204.)+.058*variation);
        ground=mix(ground,stone*vec3(.73,.84,.94),crag);
        float shore=pos.y+1.25*(bunches.r-.48)+.5*(stone.g-.13);
        vec3 silt=(vec3(.63,.61,.47)*stone+.076)*(.68+.47*smoothstep(.4,1.72,shore));
        ground=mix(silt,ground,smoothstep(.7,3.8,shore));
        float roadZ = p.y-516.;
        float road=abs(p.x-(145.+68.*sin(roadZ/152.)+25.*sin(roadZ/58.)-24.*exp(-roadZ*roadZ/4356.)));
        if(road<6.) {
          vec3 gravel=texture2D(asphalt,p/5.).rgb;
          float edge=1.-smoothstep(4.,5.95,road-1.7*grit.g);
          ground=mix(ground,vec3(.24,.19,.13)+stone*.25,edge);
          vec3 path=gravel*1.5+.046;
          float mark=(1.-smoothstep(.045,.119,abs(road-3.21)));
          mark+=float(fract(p.y/8.)<.45)*(1.-smoothstep(.05,.12,road));
          path=mix(path,vec3(.68,.68,.59),.75*mark);
          ground=mix(ground,path,1.-smoothstep(3.51,3.64,road));
        }
        vec2 localUV=(p-valleyBox.xy)/valleyBox.zw;
        if(all(greaterThanEqual(localUV,vec2(0.))) && all(lessThanEqual(localUV,vec2(1.)))) {
          vec4 site=texture2D(valley,localUV);
          ground=mix(ground,texture2D(asphalt,p/5.).rgb*1.16+.069,site.b);
          if(slide && site.r>0.) {
            vec3 rubble=texture2D(rock,p/10.+.08*bunches.rg).rgb;
            vec3 clay=mix(vec3(.23,.183,.125),vec3(.369,.311,.225),site.a);
            vec3 debris=mix(clay*(.38+grit.r*1.9),rubble*.86,.30+.32*tufts.r);
            float wetChannel=clamp(site.g*(.86+.47*tufts.g)+.14*variation,0.,1.);
            debris=mix(debris,vec3(.041,.036,.032)+grit*.22,wetChannel*.78);
            debris*=.74+.53*texture2D(field,p/67.+warp*.21).r;
            ground=mix(ground,debris,site.r);
            coverage*=1.-site.r;
          }
        }
        float sun=max(0.,dot(normalize(n),normalize(vec3(-.62,.92,-.41))));
        float cloud=.9+.16*biomes.r;
        if(!stream) {
          float cover=texture2D(field,p/1680.-offset*.00052).r;
          cloud*=1.-.26*smoothstep(.39,.83,cover)*(.28+.72*overcast);
          if(dist<76.) {
            vec2 stroke=vec2(p.x-.35*p.y,p.y+.2*p.x);
            vec3 blade=texture2D(field,stroke*vec2(.47,.135)).rgb;
            ground*=1.+(.48*blade.g+.24*blade.b-.36)*(1.-smoothstep(30.,76.,dist));
          }
        }
        vec3 light=vec3(1.1,1.04,.86)+(1.-smoothstep(.08,.62,overcast))*vec3(.35,.27,.12);
        vec3 color=ground*(vec3(.49,.59,.66)+light*sun)*cloud;
        color *= mix(vec3(1.),vec3(.25,.34,.33),coverage)*daylight*(1.-.18*rain);
        if(activeFire){
          vec2 local=p-fireSite;
          local.y-=sin(local.x/6.)*5.;
          float radius=length(local*vec2(.81,1.))+7.*(grit.r-.21);
          color=mix(color,ground*vec3(.19,.13,.11),1.-smoothstep(11.,21.,radius));
          color+=heat*vec3(.61,.105,.011)*exp(-radius*.13);
        }
        color *= 1.-.26*smoothstep(350.,1650.,dist);
        float mist=1.-exp(-pow(dist*density,2.));
        mist*=.93+.045*smoothstep(2000.,4200.,dist);
        gl_FragColor=vec4(mix(color,air,mist),1.);
        #include <colorspace_fragment>
      }`
  })
  const terrainPatches=[]
  const gridSize=halfExtent/5+1
  const samples=new Float32Array(gridSize*gridSize*2)
  for(let row=0;row<gridSize;row++) for(let col=0;col<gridSize;col++) {
    samples[2*(row*gridSize+col)]=height(col*10-halfExtent,row*10-halfExtent)
  }
  const relief=new T.DataTexture(samples,gridSize,gridSize,T.RGFormat,T.FloatType)
  relief.needsUpdate=true
  const lower=coarseIndices(2), lowest=coarseIndices(4)
  const meshSpan=600
  for(let i=-8;i<8;i++) for(let j=-8;j<8;j++) {
    const cx=(i+.5)*meshSpan,cz=(j+.5)*meshSpan
    const inner=Math.max(Math.abs(cx),Math.abs(cz))<halfExtent
    const count=inner?60:15
    const geom=new T.PlaneGeometry(meshSpan,meshSpan,count,count).rotateX(-Math.PI/2)
    const vertices=geom.attributes.position, normals=geom.attributes.normal
    for(let k=0;k<vertices.count;k++) {
      const x=cx+vertices.getX(k), z=cz+vertices.getZ(k)
      if(!inner) {
        vertices.setXYZ(k,x,height(x,z),z)
        continue
      }
      const col=(x+halfExtent)/10,row=(z+halfExtent)/10
      const offset=2*(row*gridSize+col)
      vertices.setXYZ(k,x,samples[offset],z)
      const dx=col && col<gridSize-1 ? samples[offset-2]-samples[offset+2] : height(x-10,z)-height(x+10,z)
      const dz=row && row<gridSize-1 ? samples[offset-2*gridSize]-samples[offset+2*gridSize] : height(x,z-10)-height(x,z+10)
      const len=Math.hypot(dx,20,dz)
      normals.setXYZ(k,dx/len,20/len,dz/len)
      samples[offset+1]=20/len
    }
    if(!inner) geom.computeVertexNormals()
    geom.computeBoundingSphere()
    const patchMesh=new T.Mesh(geom,material)
    patchMesh.matrixAutoUpdate=false
    scene.add(patchMesh)
    terrainPatches.push({mesh:patchMesh,inner,full:geom.index})
  }
  function visibility(camera,stream,range) {
    uniforms.stream.value=stream
    for(const patch of terrainPatches) {
      const geom=patch.mesh.geometry
      const d=geom.boundingSphere.center.distanceToSquared(camera.position)
      patch.mesh.visible=d<range*range
      if(!patch.inner || !patch.mesh.visible) continue
      const mid=stream?735:970, far=stream?1150:1540
      geom.index=d>far*far?lowest:d>mid*mid?lower:patch.full
    }
  }
  // Use the same grid as the rendered triangles. Avoid a second full set
  // of terrain noise evaluations when planting the forest.
  function treeHeight(x,z) {
    if(Math.max(Math.abs(x),Math.abs(z))>=halfExtent) return height(x,z)
    const col=(x+halfExtent)*.1,row=(z+halfExtent)*.1
    const i=Math.floor(col),j=Math.floor(row),u=col-i,v=row-j
    const k=2*(j*gridSize+i), b=k+gridSize*2
    if(u+v<=1) return samples[k]*(1-u-v)+samples[k+2]*u+samples[b]*v
    return samples[b+2]*(u+v-1)+samples[k+2]*(1-v)+samples[b]*(1-u)
  }
  return {uniforms,relief,visibility,treeHeight}
}

// Coarser interior triangles keep every vertex on the boundary of the 60 × 60
// patch. Neighbouring patches therefore meet exactly even with different LODs.
function coarseIndices(step) {
  const indices=[]
  for(let row=0;row<60;row+=step) for(let col=0;col<60;col+=step) {
    const a=row*61+col,b=a+61*step,c=b+step,d=a+step
    if(col>0 && row>0 && col+step<60 && row+step<60) {
      indices.push(a,b,d,b,c,d)
      continue
    }
    const mid=a+step*31
    const edge=(v,w,delta,boundary)=>{
      if (!boundary) indices.push(mid,v,w)
      else for(let i=v;i!==w;i+=delta) indices.push(mid,i,i+delta)
    }
    edge(a,b,61,col===0)
    edge(b,c,1,row+step===60)
    edge(c,d,-61,col+step===60)
    edge(d,a,-1,row===0)
  }
  return new T.Uint16BufferAttribute(indices,1)
}

// A single-channel coverage map avoids a canvas draw call per tree.
function canopyShade() {
  const side=3072, scale=side/6600, coverage=new Uint8Array(side*side)
  const stamps=Array.from({length:10},(_,r)=>{
    const pixels=[]
    for(let j=-r;j<=r;j++) for(let i=-r;i<=r;i++) {
      const d=Math.hypot(i,j)/(r+.5)
      if(d<1) pixels.push({offset:j*side+i,opacity:Math.min(.93,1.17*(1-d))})
    }
    return pixels
  })
  function stamp(x,z,h) {
    const u=Math.round((x+.245*h)*scale+side/2), v=Math.round((z+.14*h)*scale+side/2)
    if(Math.min(u,v,side-u,side-v)<9) return
    const centre=v*side+u
    for(const {offset,opacity} of stamps[Math.min(9,Math.round(h*scale*.53))]){
      const k=centre+offset
      coverage[k]+=(255-coverage[k])*opacity
    }
  }
  const shadowMap=new T.DataTexture(coverage,side,side,T.RedFormat)
  shadowMap.magFilter=T.LinearFilter
  shadowMap.minFilter=T.LinearMipmapLinearFilter
  shadowMap.generateMipmaps=shadowMap.needsUpdate=true
  return {shadowMap,stamp}
}

// Complementary screen-door fades make the transition depth-writing in both passes.
export function canopyMaterial(atmosphere) {
  const map=surface('trees/canopy.png',false)
  // Occupied vertical pixel bounds for each row of the 256 × 352 views.
  // Align trunks and crowns before interpolation so the two outlines never separate.
  const spans=new Float32Array([
    10,327,19,321,52,296,104,258,127,231,
    10,327,18,318,50,293,101,262,118,245,
    9,327,18,317,51,291,102,259,118,238,
    11,326,24,322,41,295,69,261,79,270,
    11,327,23,310,30,282,45,247,80,267,
    5,325,20,317,25,296,43,262,69,267,
    11,328,23,323,56,296,86,254,109,236,
    10,327,23,310,58,291,68,266,71,263,
    8,326,19,334,44,318,65,281,87,249,
    48,293,56,282,83,265,49,253,33,244
  ])
  return new T.ShaderMaterial({
    uniforms:{...atmosphere,spans:{value:spans},atlas:{value:map},slide:{value:false},eye:{value:new T.Vector3()},detail:{value:0},
      fire:{value:false},fireSite:{value:new T.Vector2(...forestSite)},heat:{value:0}},
    vertexShader:`
      attribute vec4 tree;
      attribute vec3 tint;
      attribute float kind;
      attribute float inChannel;
      uniform vec2 spans[50];
      uniform bool slide,fire;
      uniform vec2 fireSite;
      uniform float heat,clock,daylight;
      uniform vec2 wind;
      varying vec3 paint;
      varying vec4 views;
      varying float blend;
      varying float depth;
      uniform vec3 eye;
      uniform float detail;
      varying float solid;
      void main(){
        if (slide && inChannel>.5) {
          gl_Position=vec4(2.,2.,2.,1.);
          return;
        }
        vec3 middle=tree.xyz+vec3(0.,tree.w*.5,0.);
        solid=1.-smoothstep(detail-14.,detail,distance(middle,eye));
        if(solid>=1.) {gl_Position=vec4(2.,2.,2.,1.);return;}
        vec3 toEye=cameraPosition-middle;
        depth=max(length(toEye),.001);
        float up=clamp(toEye.y/depth,0.,1.);
        // The atlas uses the very same ten Blender meshes at 0, 22.5, 45,
        // 67.5 and 90 degrees. Both LODs have the same root and world scale.
        int species=int(kind+.5);
        float width=float[10](.47,.55,.56,.76,.84,.90,.63,.74,.77,1.46)[species];
        float h=species==9?1.5:1.16;
        float view=asin(up)*2.546479;
        float band=min(3.,floor(view));
        float row=4.-band;
        blend=smoothstep(0.,1.,view-band);
        float u=(kind+.5+position.x*.97)*.1;
        int k=species*5+int(band);
        float y=position.y*1.042+.5;
        vec2 bounds=mix(vec2(spans[k].x,spans[k+1].x),vec2(spans[k].y,spans[k+1].y),y)/352.;
        views=vec4(u,(row+bounds.x)*.2,u,(row-1.+bounds.y)*.2);
        vec3 right=normalize(vec3(viewMatrix[0][0],0.,viewMatrix[2][0]));
        vec3 vertical=normalize(cross(toEye,right));
        vec3 pos=middle+tree.w*(right*position.x*width*.97+vertical*(mix(bounds.x,bounds.y,blend)-.5)*h);
        float gust=sin(tree.x*.17+tree.z*.13+clock*1.38);
        pos.xz+=wind*uv.y*uv.y*(.012+.006*gust);
        paint=mix(vec3(1.),tint,.55)*daylight;
        if (fire) {
          vec2 local=tree.xz-fireSite;
          float radius=length(local*vec2(.48,1.));
          paint=mix(vec3(.42,.14,.055),paint,smoothstep(12.,30.,radius));
          paint+=vec3(1.1,.115,.014)*heat*exp(-radius*.136);
        }
        gl_Position=projectionMatrix*viewMatrix*vec4(pos,1.);
      }`,
    fragmentShader:`
      uniform sampler2D atlas;
      uniform vec3 air;
      uniform float density;
      varying vec3 paint;
      varying vec4 views;
      varying float blend;
      varying float depth;
      varying float solid;
      void main(){
        if(solid>0. && ${lodNoise}<solid) discard;
        vec4 pixel=texture2D(atlas,views.xy);
        if(blend>0.) pixel=mix(pixel,texture2D(atlas,views.zw),blend);
        if(pixel.a<.21) discard;
        vec3 color=pixel.rgb/max(pixel.a,.42)*paint;
        float mist=1.-exp(-pow(density*depth,2.));
        gl_FragColor=vec4(mix(color,air,mist),1.);
        #include <colorspace_fragment>
      }`
  })
}

function trees(scene,random,atmosphere,treeHeight) {
  const {shadowMap,stamp}=canopyShade()
  const material=canopyMaterial(atmosphere)
  const quad=new T.PlaneGeometry(1,1)
  const cells=[]
  for(let x0=-3300;x0<3300;x0+=300) for(let z0=-3300;z0<3300;z0+=300) {
    const stand=[], colors=[], kinds=[], channel=[]
    for(let k=0;k<1030;k++) {
      const x=x0+random()*300,z=z0+random()*300
      const patchiness=Math.sin(x/76)*Math.cos(z/92)+.44*Math.sin(x/41+z/30)
      if (patchiness+random()*1.25<.26 || clearing(x,z) || waterDistance(x,z)<7 ||
          (z>=1010 && z<=1810 && Math.abs(x-laneX(z))<6) ||
          Math.abs(x-roadX(z))<7 || Math.abs(x-towerX(z))<22 ||
          Math.hypot(x-base[0],z-base[1])<47 ||
          villages.some(v=>Math.hypot(v.x-x,v.z-z)<v.r)) continue
      const y=treeHeight(x,z)
      if (y<3 || y>475+random()*140) continue
      const h=9+random()*12+2.4*patchiness
      const type=random()
      const species=type<.34 ? 0 : type<.65 ? 1 : type<.79 ? 2 : 3
      const verdure=random()
      const height=species===3?h*.7:h
      const variant=Math.abs(x*.179+z*.047+height*1.67)%1
      if(Math.abs(x-gridYard[0])<32 && Math.abs(z-gridYard[1])<25)continue
      stand.push(x,y-.38,z,height)
      kinds.push(species===3 ? (y<265 && variant<.36?9:3+k%3) : variant<.24?6+species:species)
      channel.push(debrisDepth(x,z)>-2?1:0)
      colors.push(.59+verdure*.48,.88+verdure*.59,1.02+random()*.57)
      stamp(x,z,h)
    }
    if (!kinds.length) continue
    const geometry=new T.InstancedBufferGeometry()
    geometry.index=quad.index
    geometry.setAttribute('position',quad.attributes.position)
    geometry.setAttribute('uv',quad.attributes.uv)
    geometry.setAttribute('tree',new T.InstancedBufferAttribute(new Float32Array(stand),4))
    geometry.setAttribute('kind',new T.InstancedBufferAttribute(new Float32Array(kinds),1))
    geometry.setAttribute('inChannel',new T.InstancedBufferAttribute(new Float32Array(channel),1))
    geometry.setAttribute('tint',new T.InstancedBufferAttribute(new Float32Array(colors),3))
    geometry.instanceCount=kinds.length
    geometry.boundingSphere=new T.Sphere(new T.Vector3(x0+150,height(x0+150,z0+150)+10,z0+150),310)
    const cell=new T.Mesh(geometry,material)
    cell.matrixAutoUpdate=false
    scene.add(cell)
    cells.push({mesh:cell,count:kinds.length})
  }
  for (const [x,z] of towers) {
    stamp(x,z,10)
    for(let i=1;i<5;i++) stamp(x+5*i,z+3*i,6)
  }
  for(const [x,z] of [[-28,-21],...depot.lodges])
    stamp(base[0]+x,base[1]+z,18)
  return {shadowMap, cells, material}
}

export function landscape(scene,random) {
  const atmosphere={
    air:{value:scene.fog.color},density:{value:scene.fog.density},
    field:{value:fieldTexture()},clock:{value:0},wind:{value:new T.Vector2()},offset:{value:new T.Vector2()},
    rain:{value:0},overcast:{value:0},daylight:{value:1},flash:{value:0}
  }
  const dome=sky(scene,atmosphere)
  const {uniforms:ground,relief,visibility,treeHeight}=terrain(scene,atmosphere)
  const {shadowMap,cells,material}=trees(scene,random,atmosphere,treeHeight)
  mapTrees(cells)
  const nearTrees=solidTrees(scene,material.uniforms)
  ground.shade.value=shadowMap
  const water=river(scene,ground.rock.value,dome,skyShader)
  const showGrass=meadow(scene,ground,relief)
  return {
    ready:nearTrees.ready,
    update(time,weather={}) {
      const {rain=0,cloud=0,windX=0,windZ=0}=weather
      atmosphere.clock.value=time
      atmosphere.air.value=scene.fog.color
      atmosphere.density.value=scene.fog.density
      atmosphere.wind.value.set(windX,windZ)
      atmosphere.offset.value.set(weather.offsetX || 0,weather.offsetZ || 0)
      atmosphere.rain.value=rain
      atmosphere.overcast.value=cloud
      atmosphere.flash.value=weather.flash||0
      atmosphere.daylight.value=1.-.24*cloud-.24*rain+atmosphere.flash.value*.78
      water.uniforms.highQuality.value=false
    },
    reflect:water.reflect,
    conditions(slide,fire,time,site,power) {
      material.uniforms.fireSite.value.set(site.x,site.z)
      ground.fireSite.value.copy(material.uniforms.fireSite.value)
      ground.slide.value=material.uniforms.slide.value=slide
      material.uniforms.fire.value=ground.activeFire.value=fire
      material.uniforms.heat.value=ground.heat.value=power*(.94+.12*Math.sin(11*time)+.19*Math.sin(17*time))
    },
    visibleFrom(camera) {
      const stream=!!camera.userData.stream
      const eye=camera.position
      const fog=atmosphere.density.value
      const limit=Math.min(stream?1510:2020,1.58/Math.max(.0001,fog)+250)
      visibility(camera,stream,Math.min(5150,2.15/Math.max(.0001,fog)+670))
      showGrass(stream,eye,eye.y-height(eye.x,eye.z))
      nearTrees.show(cells,camera,stream?44:63)
      for(const cell of cells) {
        const geo=cell.mesh.geometry
        const d=geo.boundingSphere.center.distanceToSquared(eye)
        cell.mesh.visible=d<limit*limit
        if (!cell.mesh.visible) continue
        const near=stream?560:800
        const fraction=1.-.81*T.MathUtils.smoothstep(d,near*near,limit*limit)
        geo.instanceCount=Math.ceil(cell.count*fraction)
      }
    }
  }
}
