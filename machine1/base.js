import * as T from '/assets/three.module.js'
import {mergeGeometries} from '/assets/BufferGeometryUtils.js'
import {base, apronSize, height, gridYard} from '/assets/terrain.js'
import {depot} from '/assets/stations.js'
import {surface} from './landscape.js'

// Static components are combined by material. Dimensions and all offsets use metres.
function workshop(scene, origin) {
  const groups = new Map()
  function add(geometry, color, x,y,z, rotation=[0,0,0]) {
    const matrix = new T.Matrix4().compose(
      new T.Vector3(x,y,z),new T.Quaternion().setFromEuler(new T.Euler(...rotation)),new T.Vector3(1,1,1))
    geometry.applyMatrix4(matrix)
    if(!groups.has(color)) groups.set(color,[])
    groups.get(color).push(geometry)
  }
  function box(c,x,y,z,w,h,d,r) {add(new T.BoxGeometry(w,h,d),c,x,y,z,r)}
  function post(c,x,y,z,r,h) {add(new T.CylinderGeometry(r,r,h,10),c,x,y,z)}
  function bake() {
    for(const [color,geometries] of groups) {
      const material=new T.MeshStandardMaterial({color,roughness:.77,metalness:.08})
      const batch=new T.Mesh(mergeGeometries(geometries),material)
      batch.position.copy(origin)
      batch.castShadow=batch.receiveShadow=true
      scene.add(batch)
      geometries.forEach(g=>g.dispose())
    }
  }
  return {add,box,post,bake}
}

const silver=0x8c999f, graphite=0x273541, timber=0xb48155, white=0xe3e4db, black=0x181f21
function truck(shop,x,z,paint) {
  const {box,add}=shop
  // A tapered cabin, open load bed, mouldings and wheel hubs share the same batches as the apron.
  function cab(c,y,h,w,depth,offset,inset) {
    const g=new T.BoxGeometry(w,h,depth)
    const p=g.attributes.position
    for(let i=0;i<p.count;i++) {
      if(p.getY(i)>0) {
        p.setX(i,.91*p.getX(i))
        p.setZ(i,p.getZ(i)+(p.getZ(i)<0 ? inset : -.07))
      }
    }
    g.computeVertexNormals()
    add(g,c,x,y,z+offset)
  }
  box(black,x,.53,z,1.88,.29,4.78)
  box(paint,x,.93,z,2.09,.58,4.69)
  box(paint,x,1.26,z-.77,2.04,.23,3.13)
  box(paint,x,1.33,z-1.96,2.01,.11,.74,[.09,0,0])
  cab(0x253742,1.62,.55,2.02,2.54,-.42,.39)
  box(paint,x,1.924,z-.27,1.91,.105,2.17)
  box(silver,x,1.968,z-.26,1.82,.045,2.1)
  box(graphite,x,.93,z+1.51,1.79,.08,1.52)
  box(black,x,1.24,z+2.24,2.1,.085,.11)
  box(graphite,x,1.08,z+2.355,.46,.074,.029)
  box(graphite,x,.89,z-2.346,1.4,.33,.08)
  box(silver,x,.56,z-2.385,2.14,.14,.16)
  box(black,x,.59,z+2.38,2.17,.17,.18)
  box(silver,x,.75,z+2.355,.51,.14,.028)
  box(black,x,1.61,z+.827,1.83,.405,.036,[-.12,0,0])
  box(0xb63629,x,1.87,z+.818,.51,.06,.036)
  for(const side of [-1,1]) {
    const sx=x+side
    box(paint,sx,1.21,z+1.52,.13,.23,1.54)
    box(graphite,sx,1.34,z+1.54,.14,.046,1.54)
    box(white,x+side*.842,1,z-2.338,.42,.23,.09)
    box(0xb63629,x+side*.937,1.03,z+2.342,.217,.43,.075)
    box(white,x+side*.937,.95,z+2.38,.19,.08,.028)
    box(graphite,sx,1.62,z-.24,.104,.61,.09,[0,side*.16,side*.13])
    box(paint,x+side*.955,1.61,z+.785,.113,.59,.098,[.11,0,side*.13])
    box(paint,x+side*.96,1.62,z-1.485,.105,.702,.081,[.616,0,side*.13])
    box(black,x+side*1.115,1.441,z-1.23,.32,.18,.23)
    box(graphite,x+side*1.05,.52,z,.195,.08,2.55)
    for (const k of [-1,1]) {
      const hub=z+k*1.48
      const wheel=(radius,length,color,offset)=>add(new T.CylinderGeometry(radius,radius,length,20),
        color,x+side*offset,.531,hub,[0,0,Math.PI/2])
      wheel(.472,.33,black,.966)
      wheel(.288,.05,silver,1.123)
      wheel(.194,.055,graphite,1.137)
      wheel(.108,.057,silver,1.145)
      box(black,x+side*1.053,1.26,z+(k<0?-.49:.55),.04,.048,.21)
      for(let j=0;j<7;j++) {
        const angle=Math.PI*(j/6-.5)
        box(graphite,x+side*1.052,.531+.53*Math.cos(angle),hub+.53*Math.sin(angle),
          .123,.09,.295,[angle,0,0])
      }
    }
  }
}

function safetyFence(shop,x1,z1,x2,z2,spacing=3.4) {
  const {box,post}=shop
  const dx=x2-x1,dz=z2-z1
  const n=Math.ceil(Math.hypot(dx,dz)/spacing)
  for(let i=0;i<=n;i++) {
    post(silver,x1+i/n*dx,.77,z1+i/n*dz,.049,1.56)
    if (i%3===0) post(white,x1+i/n*dx,1.57,z1+i/n*dz,.072,.12)
  }
  for(const h of [.44,.9,1.38]) box(silver,x1+dx*.5,h,z1+dz*.5,Math.abs(dx)||.055,.061,Math.abs(dz)||.055)
}

export function baseDetails(scene) {
  const [cx,cz]=base
  const shop=workshop(scene,new T.Vector3(cx,20,cz))
  const {box,post,add}=shop
  const slab=surface('asphalt_02.jpg')
  slab.repeat.set(7,4)
  const apron=new T.Mesh(new T.BoxGeometry(apronSize[0],.16,apronSize[1]),
    new T.MeshStandardMaterial({color:0xadbdc3,map:slab,roughness:.9}))
  apron.position.set(cx,20.02,cz)
  apron.receiveShadow=true
  scene.add(apron)
  for(let i=-3;i<=3;i++) box(graphite,6.51*i,.103,0,.025,.014,26)
  for(let i=-2;i<=2;i++) box(graphite,0,.103,6.1*i,47,.014,.025)
  // Recess the beacons along the perimeter between adjacent pad corners.
  for(const side of [-1,1])for(let i=-3;i<3;i++) {
    const x=(i+.5)*6.4,z=side*12.86
    post(graphite,x,.17,z,.12,.14)
    post(0xeeb03b,x,.26,z,.085,.06)
  }
  for(const x of [-22.8,22.8]) box(0xf0e0b4,x,.12,0,.11,.016,24)
  safetyFence(shop,-23,-14,-7,-14)
  safetyFence(shop,1,-14,22,-14)
  safetyFence(shop,-23,14,22,14)
  safetyFence(shop,-24,-13,-24,-5)
  safetyFence(shop,-24,5,-24,13)
  const [px,pz,w,d]=depot.parking
  // The wheel bottoms are 59 mm above the model origin.
  box(0x485258,px,-.021,pz,w,.16,d)
  for(const [i,[x,z]] of depot.pickups.entries())truck(shop,x,z,i?0x47796a:white)
  for(const line of [-3.8,0,3.8])box(white,px+line,.065,pz,.10,.012,6.65)
  for(const [x,z] of depot.pickups)box(0xf3c455,x,.071,z-2.94,2.6,.022,.19)
  for(const [x,z] of depot.lights){
    post(silver,x,4.34,z,.097,8.68)
    box(graphite,x,8.65,z,2,.14,.18)
    for(const side of [-1,1]) {
      box(graphite,x+.83*side,8.69,z+.13,.64,.49,.19,[-.35,0,0])
      box(white,x+.83*side,8.69,z+.23,.57,.4,.02,[-.35,0,0])
    }
  }
  const [wx,wz]=depot.windsock
  post(white,wx,3.4,wz,.067,6.8)
  const sock=new T.Group()
  sock.position.set(cx+wx,26.7,cz+wz)
  sock.rotation.order='YXZ'
  scene.add(sock)
  for(let i=0;i<6;i++) {
    const r=.46-i*.047
    const band=new T.Mesh(new T.CylinderGeometry(r-.047,r,.52,16,1,true).rotateZ(-Math.PI/2),
      new T.MeshLambertMaterial({color:i%2===0?0xe15c35:white,side:T.DoubleSide}))
    band.position.x=(i+.5)*.518
    sock.add(band)
  }
  for(let i=0;i<3;i++) {
    box(0x446963,23.5,.61,-5+i*1.86,1.36,1.18,1.74)
    box(graphite,23.5,1.19,-5+i*1.86,1.46,.094,1.78)
  }
  // Walkway, balcony, radio mast and antenna on the lookout.
  for(const side of [-1,1]) {
    for(const h of [17.7,18.25]) {
      box(silver,-28, h,-21+3.2*side,6.5,.062,.064)
      box(silver,-28+3.2*side, h,-21,.064,.062,6.5)
    }
    for(let k=-3;k<=3;k++) {
      box(timber,-28+k,18,-21+3.2*side,.09,1.73,.09)
      box(timber,-28+3.2*side,18,-21+k,.09,1.73,.09)
      if (Math.abs(k)<=2) {
        box(white,-28+k,19,-21+2.53*side,.073,3.48,.091)
        box(white,-28+2.53*side,19,-21+k,.091,3.48,.073)
      }
    }
    for (let i=0;i<4;i++) box(white,-28+side*.68,25.2+i*.36,-21,1,.052,.05)
  }
  shop.bake()
  return (time,wind)=>{
    const flow=Math.min(1,wind.windSpeed/9)
    sock.rotation.y=-Math.atan2(wind.windZ,wind.windX)+.06*flow*Math.sin(time*3)
    sock.rotation.z=-1.47+1.4*Math.sqrt(flow)+.043*flow*Math.sin(time*7)
  }
}

export function substation(scene) {
  const [x,z]=gridYard,y=height(x,z)
  const shop=workshop(scene,new T.Vector3(x,y,z))
  const {box,post}=shop
  box(0x94938a,0,-1.6,0,51,3.5,36)
  for (const sign of [-1,1]) {
    safetyFence(shop,-24,-17*sign,24,-17*sign)
    safetyFence(shop,sign*24,-17,sign*24,17)
  }
  for (const dx of [-16,0,16]) {
    box(0x65797b,dx,2.01,3,8,3.8,6.7)
    for(let n=-4;n<=4;n++) box(0x9aadb3,dx+n*.75,2,3,.21,3.27,7.62)
    for(let j=-1;j<2;j++) {
      const px=dx+j*2.8
      post(silver,px,5.3,2,.17,3.58)
      for (let k=0;k<9;k++) post(0x37494f,px,4.55+k*.25,2,.39,.15)
    }
    for(const sign of [-1,1]) post(silver,dx+sign*5.4,5.1,-8,.25,10.2)
    box(silver,dx,10,-8,11.66,.48,.61)
    for(let n=-1;n<2;n++)post(graphite,dx+n*3.3,9,-8,.23,1.85)
  }
  shop.bake()
}
