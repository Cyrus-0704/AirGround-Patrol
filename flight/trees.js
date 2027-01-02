import * as T from '/assets/three.module.js'
import {GLTFLoader} from '/assets/GLTFLoader.js'

export const lodNoise='fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))+fract(dot(floor(gl_FragCoord.xy*.25),vec2(.23714,.912657)))))'
const folder='/assets/nature/trees/'

// Each Blender tree has separate wood and foliage meshes. All parts of one
// tree share its transform and bend, including while fading to the distant atlas.
const vertexShader=`
  attribute vec4 tree,shade,shape;
  uniform mat4 source;
  uniform vec2 wind;
  uniform float clock,detail;
  uniform vec3 eye;
  varying vec3 pos,n,tint;
  varying vec2 coords;
  varying float solid;
  void main(){
    vec3 middle=tree.xyz+vec3(0.,tree.w*.5,0.);
    solid=1.-smoothstep(detail-14.,detail,distance(middle,eye));
    vec3 p=(source*vec4(position,1.)).xyz;
    float seed=shade.w;
    float h=max(0.,p.y);
    float phase=seed*6.2832;
    float branch=sin(h*10.+phase);
    float bend=h*h;
    mat2 spin=mat2(shape.x,shape.y,-shape.y,shape.x);
    p.xz*=shape.zw*(1.+.095*branch);
    p.xz+=vec2(.05*(seed-.5),.019*branch)*bend;
    p.y+=.023*branch*h*(1.-h)-.042*(1.-smoothstep(0.,.06,h));
    p.xz=spin*p.xz;
    pos=tree.xyz+p*tree.w;
    float gust=sin(tree.x*.17+tree.z*.13+clock*1.38);
    pos.xz+=wind*(bend*(.012+.006*gust)+length(p.xz)*.004*sin(4.*clock+phase+13.*h));
    n=normal;
    n.xz=spin*(n.xz/shape.zw);
    coords=uv;
    tint=mix(vec3(.75),vec3(.98),h)*mix(vec3(1.),shade.rgb,.55);
    #ifdef LEAF
      tint*=mix(vec3(1.18,1.,.77),vec3(.86,1.,1.05),seed);
      tint*=vec3(.85,.94,.86);
    #endif
    gl_Position=projectionMatrix*viewMatrix*vec4(pos,1.);
  }`
const fragmentShader=`
  uniform sampler2D albedo,mask,relief;
  uniform float overcast,daylight,density,heat;
  uniform vec3 air;
  uniform bool fire;
  uniform vec2 fireSite;
  varying vec2 coords;
  varying float solid;
  varying vec3 pos,n,tint;
  void main(){
    if(solid<1. && ${lodNoise}>=solid)discard;
    float depth=distance(pos,cameraPosition);
    vec3 normalDir=normalize(n);
    #ifdef LEAF
      if(texture2D(mask,coords).r<mix(.34,.16,smoothstep(4.,38.,depth)))discard;
    #endif
    #ifdef BARK
      // Form a tangent basis from the original bark UVs, including mirrored seams.
      vec3 dx=dFdx(pos),dy=dFdy(pos);
      vec2 du=dFdx(coords),dv=dFdy(coords);
      vec3 tx=cross(dy,normalDir),ty=cross(normalDir,dx);
      vec3 t=tx*du.x+ty*dv.x, b=tx*du.y+ty*dv.y;
      float weight=inversesqrt(max(1.e-15,max(dot(t,t),dot(b,b))));
      vec3 micro=texture2D(relief,coords).xyz*2.-1.;
      normalDir=normalize(normalDir+weight*(micro.x*t-micro.y*b)*.85);
    #endif
    float sun=dot(normalDir,normalize(vec3(-.62,.92,-.41)));
    #ifdef LEAF
      sun=abs(sun)*.88;
    #endif
    vec3 rgb=texture2D(albedo,coords).rgb*tint*daylight*(.70+.18*normalDir.y+max(0.,sun)*1.46*(1.-.78*overcast));
    if(fire)rgb+=vec3(1.08,.154,.018)*heat*exp(-length((pos.xz-fireSite)*vec2(.81,1.))*.14);
    gl_FragColor=vec4(mix(rgb,air,1.-exp(-pow(density*depth,2.))),1.);
    #include <colorspace_fragment>
  }`

export function solidTrees(scene,uniforms) {
  const attr=()=>new T.InstancedBufferAttribute(new Float32Array(512*4),4).setUsage(T.DynamicDrawUsage)
  const variants=Array.from({length:10},()=>({tree:attr(),shade:attr(),shape:attr(),parts:[],count:0}))
  const textures=new Map(),loader=new T.TextureLoader()
  function texture(key,color=false) {
    if(!textures.has(key))textures.set(key,loader.loadAsync(folder+key+'.jpg').then(tex=>{
      if(color)tex.colorSpace=T.SRGBColorSpace
      tex.wrapS=tex.wrapT=T.RepeatWrapping
      tex.flipY=false
      tex.anisotropy=4
      return tex
    }))
    return textures.get(key)
  }
  let loaded=false
  const ready=new GLTFLoader().loadAsync(folder+'linxun-forest.glb').then(async ({scene:source})=>{
    source.updateMatrixWorld(true)
    await Promise.all(source.children.map(async group=>{
      const [,index,key]=/^T(\d+)_(\w+)$/.exec(group.name)
      const variant=variants[index], part=group.isMesh?group:group.children[0]
      const leaf=key.endsWith('Leaf'), bark=!leaf && !key.startsWith('grove')
      const [albedo,mask,relief]=await Promise.all([texture(key,true),
        leaf && texture((key==='youngLeaf'?'firLeaf':key)+'_a'),bark && texture(key+'_n')])
      const geo=new T.InstancedBufferGeometry()
      geo.index=part.geometry.index
      geo.attributes={...part.geometry.attributes,tree:variant.tree,shade:variant.shade,shape:variant.shape}
      const material=new T.ShaderMaterial({
        uniforms:{...uniforms,source:{value:part.matrixWorld},albedo:{value:albedo},mask:{value:mask},relief:{value:relief}},
        defines:leaf?{LEAF:1}:bark?{BARK:1}:{},side:leaf?T.DoubleSide:T.FrontSide,vertexShader,fragmentShader
      })
      const mesh=new T.Mesh(geo,material)
      mesh.name=group.name
      mesh.frustumCulled=mesh.visible=false
      scene.add(mesh)
      variant.parts.push(mesh)
    }))
    loaded=true
  })
  const frustum=new T.Frustum(),matrix=new T.Matrix4(),sphere=new T.Sphere()
  function show(cells,camera,range) {
    if(!loaded)return
    const eye=camera.position
    camera.updateMatrixWorld()
    frustum.setFromProjectionMatrix(matrix.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse))
    uniforms.eye.value.copy(eye)
    uniforms.detail.value=range
    for(const item of variants)item.count=0
    for(const {mesh} of cells) {
      const geom=mesh.geometry,c=geom.boundingSphere.center
      if(Math.abs(eye.x-c.x)>150+range || Math.abs(eye.z-c.z)>150+range)continue
      const {tree,kind,tint,inChannel}=geom.attributes
      for(let i=0;i<tree.count;i++) {
        const x=tree.getX(i),y=tree.getY(i),z=tree.getZ(i),h=tree.getW(i)
        if((x-eye.x)**2+(z-eye.z)**2+(y+h*.5-eye.y)**2>=range*range)continue
        if(uniforms.slide.value && inChannel.getX(i))continue
        sphere.center.set(x,y+h*.5,z)
        sphere.radius=h*.84+1
        if(!frustum.intersectsSphere(sphere))continue
        // Stable position-based variation never depends on camera, weather or frame number.
        const species=kind.getX(i),a=x*.75+z*.39
        const seed=Math.abs(x*.179+z*.047+h*1.67)%1
        const item=variants[species]
        const j=item.count++
        item.tree.setXYZW(j,x,y,z,h)
        item.shade.setXYZW(j,tint.getX(i),tint.getY(i),tint.getZ(i),seed)
        item.shape.setXYZW(j,Math.cos(a),Math.sin(a),.98+.16*Math.sin(x),.99+.17*Math.sin(z))
      }
    }
    for(const {tree,shade,shape,count,parts} of variants) {
      if(count)tree.needsUpdate=shade.needsUpdate=shape.needsUpdate=true
      for(const mesh of parts) {
        mesh.visible=count>0
        mesh.geometry.instanceCount=count
      }
    }
  }
  return {ready,show}
}
