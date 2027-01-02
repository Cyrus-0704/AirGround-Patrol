import * as T from '/assets/three.module.js';
import {height,halfExtent,towers,villages,riverX,riverWidth,lakes,waterLevel,routeTarget,targetLabel,patrolHeight} from '/assets/terrain.js';
import {corridorMesh,rescueBoundary} from '/assets/airspace.js';
import {drone} from './ui.js';
import {bases,damagedTower,towerPoint,restingAngle} from '/assets/tower.js';
import {stationLabel} from '/assets/stations.js';
import {drawNavigation,fixedLane,paired,showRescue} from './navigation.js';

const stretch=1.85;
const size=2*halfExtent;
const bottom=-223;
const rad=Math.PI/180;
const clamp=T.MathUtils.clamp;
const ground=(x,z)=>Math.max(waterLevel,height(x,z))*stretch;
const pt=(x,y,z)=>new T.Vector3(x,y,z);

// The overlay is painted once in world metres. It is draped on the real DEM,
// so river bends, roads and pylons continue to line up under camera rotation.
function cartography(model) {
  const surface=document.createElement('canvas');
  surface.width=surface.height=1536;
  const ctx=surface.getContext('2d');
  ctx.translate(surface.width/2,surface.height/2);
  ctx.scale(surface.width/size,surface.height/size);
  ctx.lineJoin=ctx.lineCap='round';
  function path(points) {
    ctx.beginPath();
    for (const [x,z] of points) ctx.lineTo(x,z);
  }
  function stroke(color,width) {
    ctx.strokeStyle=color;
    ctx.lineWidth=width;
    ctx.stroke();
  }
  const east=model.river.map(([x,z])=>[x+riverWidth(z),z]);
  const west=model.river.map(([x,z])=>[x-riverWidth(z),z]);
  for (const bank of [[...east,...west.reverse()],...lakes.map(l=>l.shore)]) {
    path(bank);
    ctx.closePath();
    stroke('#98d3be59',32);
    stroke('#8dd6ed',11);
    const fill=ctx.createLinearGradient(-300,-800,280,920);
    fill.addColorStop(0,'#267ba2');
    fill.addColorStop(.57,'#4aaebd');
    fill.addColorStop(1,'#276790');
    ctx.fillStyle=fill;
    ctx.fill();
    stroke('#8be1e3a5',6);
  }
  path(model.road);
  stroke('#1e322c',26);
  if (model.songlinRoad?.length > 1) {
    path(model.songlinRoad);
    stroke('#1e322c',20);
    stroke('#e6d5a8',10);
    path(model.road);
  }
  stroke('#e6d5a8',14);
  path(towers);
  stroke(model.mission==='power'?'#ffc462':'#e3cea582',model.mission==='power'?11:6);
  for(const v of villages) {
    ctx.beginPath();
    ctx.ellipse(v.x,v.z,v.r,v.r*.84,-.31,0,Math.PI*2);
    ctx.fillStyle='#b5a46cae';
    ctx.fill();
  }
  const map=new T.CanvasTexture(surface);
  map.colorSpace=T.SRGBColorSpace;
  map.anisotropy=4;
  return map;
}

function reliefMesh(scene,model) {
  const grid=256;
  const geom=new T.PlaneGeometry(size,size,grid,grid).rotateX(-Math.PI/2);
  const points=geom.attributes.position;
  const fitPoints=[];
  for(let i=0;i<points.count;i++) {
    const x=points.getX(i),z=points.getZ(i),y=ground(x,z);
    points.setY(i,y);
    if(i%8===0) fitPoints.push([x,y,z]);
  }
  geom.computeVertexNormals();
  // Repeating noise modulates land cover only. Heights never come from this map.
  const data=new Uint8Array(256*256*4);
  let seed=29163;
  for(let i=0;i<data.length;i++) {
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    data[i]=seed>>>24;
  }
  const noise=new T.DataTexture(data,256,256);
  noise.wrapS=noise.wrapT=T.RepeatWrapping;
  noise.magFilter=T.LinearFilter;
  noise.minFilter=T.LinearMipmapLinearFilter;
  noise.generateMipmaps=true;
  noise.needsUpdate=true;
  const terrain=new T.ShaderMaterial({
    uniforms:{cover:{value:noise},chart:{value:cartography(model)},stretch:{value:stretch}},
    vertexShader:`
      varying vec3 p, n;
      varying vec2 tc;
      void main(){
        p=position;
        n=normal;
        tc=uv;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
      }`,
    fragmentShader:`
      uniform sampler2D cover,chart;
      uniform float stretch;
      varying vec3 p,n;
      varying vec2 tc;
      void main(){
        vec3 normalDir=normalize(n);
        float h=p.y/stretch;
        float sun=clamp(.49+.65*dot(normalDir,normalize(vec3(-.9,.56,-.48))),.06,1.);
        vec3 canopy=texture2D(cover,p.xz*.000082).rgb;
        vec3 grit=texture2D(cover,p.xz*.00053).rgb;
        float grove=smoothstep(.24,.82,.68*canopy.x+.32*grit.g);
        float rock=smoothstep(185.,650.,h+132.*(1.-normalDir.y)+42.*(grit.r-.5));
        vec3 land=mix(vec3(.024,.097,.080),vec3(.068,.161,.109),grove);
        land=mix(land,vec3(.179,.228,.209),rock);
        land=mix(land,vec3(.33,.40,.42),smoothstep(485.,708.,h));
        land*=.43+.71*sun+.35*(grit.b-.5)+.21*(canopy.z-.5);
        float q=h/50.;
        float contour=abs(fract(q+.5)-.5);
        float opacity=(1.-smoothstep(.0,max(.012,fwidth(q)*.72),contour))*smoothstep(28.,60.,h);
        land+=vec3(.063,.097,.093)*opacity;
        vec4 printLayer=texture2D(chart,tc);
        land=mix(land,printLayer.rgb,printLayer.a);
        vec2 square=abs(fract(p.xz/500.+.5)-.5);
        vec2 gap=square/max(fwidth(p.xz/500.),vec2(.0001));
        land+=vec3(.011,.019,.021)*(1.-smoothstep(.05,.68,min(gap.x,gap.y)));
        gl_FragColor=vec4(land,1.);
        #include <colorspace_fragment>
      }`
  });
  scene.add(new T.Mesh(geom,terrain));
  const edges=[],walls=[],colors=[];
  const corner=[[-1,-1],[1,-1],[1,1],[-1,1],[-1,-1]];
  for(let k=0;k<4;k++) {
    const a=corner[k],b=corner[k+1];
    for(let i=0;i<grid;i++) {
      const x=(a[0]+(b[0]-a[0])*i/grid)*halfExtent;
      const z=(a[1]+(b[1]-a[1])*i/grid)*halfExtent;
      const y=ground(x,z);
      edges.push(pt(x,y+1,z));
      fitPoints.push([x,y,z],[x,bottom,z]);
    }
  }
  const rim=edges.map(v=>pt(v.x,bottom,v.z));
  const top=new T.Color('#335b59'),foot=new T.Color('#101f29');
  for(let i=0;i<edges.length;i++) {
    const j=(i+1)%edges.length;
    for(const point of [edges[i],rim[i],rim[j],rim[j],edges[j],edges[i]]) {
      walls.push(point.x,point.y,point.z);
      const color=point.y===bottom ? foot : top;
      colors.push(color.r,color.g,color.b);
    }
  }
  const sides=new T.BufferGeometry();
  sides.setAttribute('position',new T.Float32BufferAttribute(walls,3));
  sides.setAttribute('color',new T.Float32BufferAttribute(colors,3));
  scene.add(new T.Mesh(sides,new T.MeshBasicMaterial({vertexColors:true,side:T.DoubleSide})));
  for(const [line,color] of [[rim,'#477681'],[edges,'#88bfad']]) {
    scene.add(new T.LineLoop(new T.BufferGeometry().setFromPoints(line),
      new T.LineBasicMaterial({color,transparent:true,opacity:.7})));
  }
  // Small structures are instanced. An individual tower remains visible at route zoom.
  const aprons=model.stations?.filter(site=>site.size) || [];
  const buildings=new T.InstancedMesh(new T.BoxGeometry(),new T.MeshLambertMaterial(),
    villages.length*7+towers.length+1+(aprons.length||1));
  const dummy=new T.Object3D();
  let count=0;
  function draw(x,z,w,d,h,color) {
    dummy.position.set(x,ground(x,z)+h/2,z);
    dummy.scale.set(w,h,d);
    dummy.updateMatrix();
    buildings.setMatrixAt(count,dummy.matrix);
    buildings.setColorAt(count++,new T.Color(color));
  }
  for(const v of villages) {
    for(const [x,z] of [[-32,-22],[0,-25],[30,-23],[-31,9],[0,3],[29,12],[6,35]]) draw(v.x+x,v.z+z,20,17,23,'#edd5a3');
  }
  for (const [i,[x,z]] of towers.entries())if(i!==damagedTower)draw(x,z,10,10,40*stretch,'#d7c098');
  const slot=count;
  const [tx,ty,tz]=bases[damagedTower];
  draw(tx,tz,10,10,8*stretch,'#d7c098');
  draw(tx,tz,5,5,32*stretch,'#d7c098');
  if(aprons.length)for(const {x,z,size} of aprons)draw(x,z,size[0],size[1],2,'#d7f6ee');
  else draw(model.base[0],model.base[1],65,46,13,'#d7f6ee');
  scene.add(buildings,new T.AmbientLight('#d4e4e8',1.7));
  const light=new T.DirectionalLight('#fff2d8',2.2);
  light.position.set(-700,900,450);
  scene.add(light);
  let previousAngle;
  function tower(angle=0) {
    if(previousAngle===angle)return;
    previousAngle=angle;
    const a=clamp(angle,0,restingAngle);
    const project=([x,y,z])=>pt(x,y*stretch,z);
    const joint=project(towerPoint(a,0,8)), tip=project(towerPoint(a,0,40));
    function segment(index,from,to,width) {
      dummy.position.lerpVectors(from,to,.5);
      dummy.scale.set(width,from.distanceTo(to),width);
      dummy.quaternion.setFromUnitVectors(pt(0,1,0),to.clone().sub(from).normalize());
      dummy.updateMatrix();
      buildings.setMatrixAt(index,dummy.matrix);
    }
    segment(slot,pt(tx,ty*stretch,tz),joint,8);
    segment(slot+1,joint,tip,4.5);
    buildings.instanceMatrix.needsUpdate=true;
  }
  return {fitPoints,tower,update(next) {
    const old=terrain.uniforms.chart.value;
    terrain.uniforms.chart.value=cartography(next);
    old.dispose();
  }};
}

function legacyRoute(route,home,color) {
  const points=[];
  const path=[home,...route,route[0]];
  for(let i=1;i<path.length;i++) {
    const [ax,az]=path[i-1], [bx,bz]=path[i];
    const n=Math.ceil(Math.hypot(bx-ax,bz-az)/30);
    for(let j=0;j<n;j++) {
      const t=j/n, x=ax+(bx-ax)*t, z=az+(bz-az)*t;
      points.push(pt(x,ground(x,z)+14,z));
    }
  }
  const line=new T.Line(new T.BufferGeometry().setFromPoints(points),
    new T.LineDashedMaterial({color,transparent:true,dashSize:71,gapSize:35}));
  line.computeLineDistances();
  line.userData.highlight=active=>{line.material.opacity=active?1:.68;};
  line.userData.dispose=()=>{line.geometry.dispose();line.material.dispose();};
  return line;
}

function plans(scene,colors,redraw) {
  const layers=new Map();
  let rescue;
  return (model,planes,selected,showRoute,custom)=>{
    if(rescue && rescue.userData.zone!==model.rescueZone) {
      scene.remove(rescue);
      rescue.userData.dispose();
      rescue=null;
    }
    const visible=showRescue(model,showRoute);
    if(visible && !rescue) {
      rescue=rescueBoundary(model.rescueZone,stretch);
      scene.add(rescue);
    }
    if(rescue)rescue.visible=!!visible;
    const transferOf=i=>{
      const plane=planes.find(p=>p.id===i+1);
      return plane?.navigation || plane?.pad || plane?.reentry?null:plane?.corridor;
    };
    for (const [i,g] of layers) {
      const {transfer,entry=0}=transferOf(i)||{};
      if(g.userData.plan!==model.routes[i] || String(transfer||'')!==g.userData.transfer || entry!==g.userData.entry) {
        scene.remove(g);
        g.userData.dispose();
        layers.delete(i);
      } else g.visible=showRoute(i);
    }
    let built=false;
    model.routes.forEach((route,i)=>{
      if(!showRoute(i) || !fixedLane(model,i)) return;
      if(!layers.has(i)) {
        if(built) {redraw();return;}
        const origin=model.homes?.[i]||model.base;
        const {transfer,entry=0}=transferOf(i)||{};
        const group=model.corridor ? corridorMesh(route,origin,colors[i],stretch,transfer,model.corridor,entry)
          : legacyRoute(route,origin,colors[i]);
        group.userData.plan=route;
        group.userData.transfer=String(transfer||'');
        group.userData.entry=entry;
        scene.add(group);
        layers.set(i,group);
        built=true;
      }
      layers.get(i).userData.highlight(custom || i+1===selected);
    });
  };
}

// Crisp screen-space symbols use the same camera projection as the terrain.
// Labels can move to avoid a collision, but the aircraft and tether never move.
function annotations(canvas,colors) {
  const ctx=canvas.getContext('2d');
  let w=0,h=0,project;
  const occupied=[],targets=[];
  const inside=([x,y],pad=0)=>x>=pad && x<=w-pad && y>=pad && y<=h-pad;
  const disc=(x,y,r,fill,stroke)=>{
    ctx.beginPath();
    ctx.arc(x,y,r,0,Math.PI*2);
    ctx.fillStyle=fill;
    ctx.fill();
    if(stroke) {
      ctx.lineWidth=1.15;
      ctx.strokeStyle=stroke;
      ctx.stroke();
    }
  };
  function line(start,end,color,width=1) {
    ctx.beginPath();
    ctx.moveTo(...start);
    ctx.lineTo(...end);
    ctx.strokeStyle=color;
    ctx.lineWidth=width;
    ctx.stroke();
  }
  function label(x,y,title,color,id=0,emphasis=false,extend=false) {
    if(!inside([x,y])) return;
    ctx.font=(emphasis?'700 ':'600 ')+(emphasis?'12':'11')+'px "Segoe UI","Microsoft YaHei UI",sans-serif';
    const width=Math.ceil(ctx.measureText(title).width)+16;
    const dy=id?20:10;
    const slots=[[dy,-19],[-width-dy,-15],[dy,12],[-width-dy,14],[dy,-45],[-width-dy,-41],
      [dy,37],[-width-dy,40],[dy,-71],[-width-dy,-71],[dy,62],[-width-dy,65]]
    // At valley scale a full formation can occupy all short leader positions.
    if(extend)for(const x of [65,125,185])for(const y of [-10,-36,16,-62,42])
      slots.push([x,y],[-width-x,y])
    for(const [dx,offset] of slots) {
      const left=x+dx,top=y+offset,right=left+width,bottom=top+21;
      if(left<5 || right>w-5 || top<4 || bottom>h-5) continue;
      if(occupied.some(([a,b,c,d])=>right+3>a && left<c+3 && bottom+2>b && top<d+2)) continue;
      occupied.push([left,top,right,bottom]);
      if(id) targets.push({id,left,top,right,bottom});
      line([x,y],[clamp(x,left,right),clamp(y,top,bottom)],color+'a0');
      ctx.beginPath();
      ctx.roundRect(left,top,width,21,6);
      ctx.fillStyle=emphasis?'#0b1a20f5':'#0b141de0';
      ctx.fill();
      ctx.lineWidth=1;
      ctx.strokeStyle=emphasis?color:'#e7f5ff30';
      ctx.stroke();
      ctx.fillStyle=color;
      ctx.fillText(title,left+8,top+10.5);
      return;
    }
  }
  function aircraft(p,active) {
    const [x,y]=project(p.x,p.y*stretch,p.z);
    if(!inside([x,y])) return;
    const foot=project(p.x,ground(p.x,p.z),p.z);
    const tint=colors[p.id-1];
    if(y+5<foot[1]) {
      disc(...foot,3,'#04161dcc',tint);
      ctx.setLineDash([3,3]);
      line([x,y],foot,'#e7ffffcd',1.25);
      ctx.setLineDash([]);
    }
    const direction=(p.yaw+(p.pan||0))*rad;
    const beam=project(p.x+Math.sin(direction)*100,p.y*stretch,p.z-Math.cos(direction)*100);
    const head=project(p.x+Math.sin(p.yaw*rad)*100,p.y*stretch,p.z-Math.cos(p.yaw*rad)*100);
    ctx.save();
    ctx.translate(x,y);
    if(active) {
      const theta=Math.atan2(beam[1]-y,beam[0]-x);
      const cone=ctx.createRadialGradient(0,0,0,0,0,67);
      cone.addColorStop(0,tint+'93');
      cone.addColorStop(1,tint+'00');
      ctx.beginPath();
      ctx.moveTo(0,0);
      ctx.arc(0,0,67,theta-.74,theta+.74);
      ctx.fillStyle=cone;
      ctx.fill();
      disc(0,0,16,'#05182085',tint);
    } else ctx.scale(.8,.8);
    ctx.rotate(Math.atan2(head[1]-y,head[0]-x)+Math.PI/2);
    ctx.beginPath();
    if(p.ground) ctx.roundRect(-7,-10,14,20,3);
    else {ctx.moveTo(0,-13);ctx.lineTo(9,10);ctx.lineTo(0,6);ctx.lineTo(-9,10);ctx.closePath();}
    ctx.fillStyle=tint;
    ctx.fill();
    ctx.strokeStyle='#081317';
    ctx.lineWidth=2;
    ctx.stroke();
    ctx.restore();
    targets.push({id:p.id,left:x-13,top:y-13,right:x+13,bottom:y+13});
  }
  function arrows(route,color,altitude,active,twoWay) {
    const step=active ? 69 : 109;
    for(let j=0;j<route.length;j++) {
      const [x,z]=route[j],[u,v]=route[(j+1)%route.length];
      const direction=project(u,ground(x,z),v);
      const origin=project(x,ground(x,z),z);
      const dx=direction[0]-origin[0],dy=direction[1]-origin[1];
      const repeat=Math.floor(Math.hypot(dx,dy)/step);
      if(!repeat) continue;
      for(let k=0;k<repeat;k++) {
        const t=(k+(twoWay ? .25 : .5))/repeat;
        const a=x+(u-x)*t,b=z+(v-z)*t;
        const pos=project(a,ground(a,b)+altitude,b);
        if(!inside(pos,5)) continue;
        ctx.save();
        ctx.translate(...pos);
        ctx.rotate(Math.atan2(dy,dx));
        ctx.beginPath();
        ctx.moveTo(-3,-3.3);ctx.lineTo(2,0);ctx.lineTo(-3,3.3);
        ctx.strokeStyle='#07171bcd';ctx.lineWidth=3.2;ctx.stroke();
        ctx.strokeStyle=color;ctx.lineWidth=1.65;ctx.stroke();
        ctx.restore();
      }
    }
  }
  function paint(state,width,depth,projection) {
    w=width;h=depth;project=projection;
    const {selected,planes,run,trails,incidents,model,showRoute}=state;
    const dpr=Math.min(2,window.devicePixelRatio||1);
    if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)) {
      canvas.width=Math.round(w*dpr);
      canvas.height=Math.round(h*dpr);
    }
    ctx.setTransform(dpr,0,0,dpr,0,0);
    ctx.clearRect(0,0,w,h);
    ctx.textBaseline='middle';
    ctx.lineJoin=ctx.lineCap='round';
    occupied.length=targets.length=0;
    occupied.push([0,0,Math.min(382,w*.68),57],[w-160,0,w,64],[0,h-84,299,h],
      [0,h-59,w>650?480:335,h],[w-60,h-229,w,h]);
    const pads=model.stations || [{x:model.base[0],z:model.base[1],name:'起降平台'}];
    const garages=model.roverStations || [];
    for (const {x,z} of [...pads,...garages]) {
      const [a,b]=project(x,ground(x,z)+3,z);
      occupied.push([a-8,b-8,a+8,b+8]);
    }
    const linesAt=model.corridor ? (model.corridor.floor+model.corridor.ceiling)*.5*stretch : 14;
    model.routes.forEach((route,i)=>{
      if(showRoute(i) && fixedLane(model,i))arrows(route,colors[i],linesAt,i===selected-1,paired(model,i,showRoute));
    });
    trails.forEach((path,i)=>{
      if(path.length<2) return;
      ctx.beginPath();
      for(const [x,z,y] of path) ctx.lineTo(...project(x,y*stretch,z));
      ctx.strokeStyle='#061118c9';ctx.lineWidth=3.75;ctx.stroke();
      ctx.strokeStyle=colors[i];ctx.lineWidth=2;ctx.stroke();
    });
    for(const item of incidents) {
      if(item.run_id!==run || !item.position) continue;
      const [x,y,z]=item.position;
      const pos=project(x,y*stretch,z);
      disc(...pos,9,'#fb813137','#ff964e96');
      disc(...pos,4,'#ff8b37','#fff0e0');
    }
    const sorted=[...planes].sort((a,b)=>(a.id===selected)-(b.id===selected));
    for(const p of sorted) {
      const [x,y]=project(p.x,p.y*stretch,p.z);
      occupied.push([x-14,y-14,x+14,y+14]);
    }
    drawNavigation(ctx,state,(x,z,y)=>project(x,y==null?ground(x,z)+2:y*stretch,z),occupied,
      (pos,title,tint)=>label(...pos,title,tint,0,true));
    for(const p of sorted.reverse()) {
      const selectedPlane=p.id===selected;
      const suffix=fixedLane(model,p.id-1) && !p.navigation && selectedPlane && p.corridor?.warning?' · '+p.corridor.warning:'';
      label(...project(p.x,p.y*stretch,p.z),drone(p.id)+suffix,
        suffix?'#ffbf71':colors[p.id-1],p.id,selectedPlane);
    }
    const active=planes.find(p=>p.id===selected);
    const goal=active && !active.navigation && fixedLane(model,selected-1) && showRoute(selected-1) && active.mode!=='SWAP' && routeTarget(active,model.routes[selected-1]);
    if(goal) {
      const [x,z]=goal;
      const tint=colors[selected-1];
      const pos=project(x,ground(x,z)+(active.pad || active.homeLeg?1.1:patrolHeight(selected))*stretch,z);
      if(active.reentry || active.mode==='DIVERT') {
        ctx.setLineDash([5,4]);
        line(project(active.x,active.y*stretch,active.z),pos,tint,2);
        ctx.setLineDash([]);
      }
      disc(...pos,6,'#08151e',tint);
      disc(...pos,2,'#fff');
      label(...pos,targetLabel(active),tint,0,true);
    }
    function station(site,rover) {
      const {x,z,name}=site;
      const pos=project(x,ground(x,z)+3,z),tint=rover?'#ffdb91':'#c0fff1';
      disc(...pos,7,'#102328',tint);
      ctx.font='bold 10px Consolas';
      ctx.fillStyle=tint;
      ctx.fillText(rover?'G':'H',pos[0]-3,pos[1]+.5);
      const title=stationLabel(site,planes,selected,state.magnification>=2.5);
      if(name!==active?.station || !goal)label(...pos,title,tint,0,false,title!==name);
    }
    for(const site of pads) station(site,false);
    for(const site of garages) station(site,true);
    for(const p of sorted.reverse()) aircraft(p,p.id===selected);
    if(showRescue(model,showRoute)) {
      const {west,north,ceiling,name}=model.rescueZone;
      label(...project(west,ground(west,north)+ceiling*stretch,north),name,'#cdeef6');
    }
    model.routes.forEach((route,i)=>{
      if(!showRoute(i) || !fixedLane(model,i)) return;
      const both=paired(model,i,showRoute);
      if(both && selected!==i+1 && (i%2 || selected===i+2)) return;
      const [x,z]=route.reduce((a,b)=>Math.hypot(...a)>Math.hypot(...b)?a:b);
      label(...project(x,ground(x,z)+linesAt,z),'航线 '+String(i+1).padStart(2,'0'),colors[i]);
    });
    for(const site of [{name:'云杉湖',x:riverX(454),z:454},...lakes]) {
      label(...project(site.x,waterLevel*stretch,site.z),site.name,'#a1e6fa');
    }
    const mission=active?.mission || model.mission;
    if(mission==='slide' || state.magnification>2) {
      for(const v of villages) label(...project(v.x,ground(v.x,v.z)+21,v.z),v.name,'#f9d596');
    }
    if(mission==='power') towers.forEach(([x,z],i)=>{
      if(i%6===0) label(...project(x,ground(x,z)+40*stretch,z),'T'+String(i+1).padStart(2,'0'),'#ffda86');
    });
  }
  return {
    paint,
    hit(x,y) {
      return targets.findLast(o=>x>=o.left && x<=o.right && y>=o.top && y<=o.bottom)?.id;
    }
  };
}

// Orthographic projection keeps the horizontal scale and relative UAV positions
// stable when the operator changes elevation or follows a climbing aircraft.
export function createTerrain(canvas,marks,actions) {
  const renderer=new T.WebGLRenderer({canvas,alpha:true,antialias:true});
  renderer.debug.onShaderError=()=>actions.fallback(new Error('Terrain shader compilation failed'));
  canvas.addEventListener('webglcontextlost',()=>actions.fallback(new Error('WebGL context lost')));
  renderer.setPixelRatio(Math.min(1.65,window.devicePixelRatio||1));
  const scene=new T.Scene();
  const camera=new T.OrthographicCamera(-1,1,1,-1,1,30000);
  const overlay=annotations(marks,actions.colors);
  const airways=plans(scene,actions.colors,actions.redraw);
  const pivot=pt(0,0,0);
  const cameraAxis=pt(0,0,1);
  const viewProjection=new T.Matrix4();
  let land,previousModel,azimuth,elevation,magnification,scale=1;
  let w=0,h=0,drag=null,pan=false,orientation='',fit,mid;
  let area=null;
  function reset() {
    area=null;
    azimuth=.26;
    elevation=.59;
    magnification=1;
    pivot.set(0,0,0);
    actions.redraw();
  }
  function project(x,y,z) {
    const m=viewProjection.elements;
    return [(1+m[0]*x+m[4]*y+m[8]*z+m[12])*w/2,
      (1-m[1]*x-m[5]*y-m[9]*z-m[13])*h/2];
  }
  function frame(state) {
    if (state.target) {
      const p=state.target;
      pivot.set(p.x,p.y*stretch,p.z);
      magnification=Math.max(1.15,magnification);
    }
    const a=Math.sin(azimuth),b=Math.cos(azimuth),c=Math.sin(elevation),d=Math.cos(elevation);
    const key=[azimuth,elevation,w,h].join('/');
    if(key!==orientation) {
      let extent=0,top=-Infinity,low=Infinity;
      for(const [x,y,z] of land.fitPoints) {
        const vertical=y*d-c*(a*x+b*z);
        extent=Math.max(extent,Math.abs(x*b-z*a));
        top=Math.max(top,vertical);
        low=Math.min(low,vertical);
      }
      // Keep the plate visible all the way around, including south-facing cliffs.
      fit=Math.min((w-59)/(2*extent),(h-56)/(top-low));
      mid=(top+low)*.5;
      orientation=key;
    }
    if(area && !state.target) {
      // Fit in the current rotated camera axes, including relief and the top rail.
      const xs=[],ys=[];
      for(const [x,z] of area) {
        xs.push(x*b-z*a);
        const y=ground(x,z)*d-c*(a*x+b*z);
        ys.push(y,y+125*stretch*d);
      }
      const u=(Math.min(...xs)+Math.max(...xs))/2;
      const v=(Math.min(...ys)+Math.max(...ys))/2;
      const sx=Math.max(...xs)-Math.min(...xs)+250;
      const sy=Math.max(...ys)-Math.min(...ys)+180;
      const targetScale=Math.min((w-145)/sx,(h-125)/sy);
      magnification=clamp(targetScale/fit,1,10);
      const offset=mid*clamp(2-magnification,0,1);
      pivot.set(b*u-a*c*(v-offset),d*(v-offset),-a*u-b*c*(v-offset));
      area=null;
    }
    scale=Math.max(.002,fit*magnification);
    const offset=state.target?0:mid*clamp(2-magnification,0,1);
    camera.left=-w/(2*scale);
    camera.right=-camera.left;
    camera.top=h/(2*scale)+offset;
    camera.bottom=-h/(2*scale)+offset;
    cameraAxis.set(a*d,c,b*d);
    camera.position.copy(pivot).addScaledVector(cameraAxis,13500);
    camera.lookAt(pivot);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    viewProjection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
  }
  function paint(state) {
    const width=canvas.clientWidth,depth=canvas.clientHeight;
    if(w!==width || h!==depth) {
      w=width;h=depth;
      renderer.setSize(w,h,false);
    }
    if(!land) land=reliefMesh(scene,state.model);
    else if(previousModel!==state.model) land.update(state.model);
    previousModel=state.model;
    land.tower(state.towerAngle);
    pan=state.pan;
    airways(state.model,state.planes,state.selected,state.showRoute,state.custom);
    frame(state);
    renderer.render(scene,camera);
    overlay.paint({...state,magnification},w,h,project);
    const north=Math.atan2(Math.sin(azimuth),Math.sin(elevation)*Math.cos(azimuth))/rad;
    const reading='横向 '+Math.round(w/scale/10)*10+' m';
    return {north,scale:reading};
  }
  function panBy(dx,dy) {
    const a=Math.sin(azimuth),b=Math.cos(azimuth);
    const forward=dy/Math.sin(elevation);
    pivot.x=clamp(pivot.x-(dx*b+forward*a)/scale,-halfExtent,halfExtent);
    pivot.z=clamp(pivot.z+(dx*a-forward*b)/scale,-halfExtent,halfExtent);
  }
  function zoom(step) {
    magnification=clamp(magnification*step,1,11);
    if(magnification===1) {actions.release();pivot.set(0,0,0);}
    actions.redraw();
  }
  function focus() {
    area=null;
    magnification=Math.max(magnification,3.4);
    actions.redraw();
  }
  canvas.oncontextmenu=e=>e.preventDefault();
  canvas.onwheel=e=>{
    e.preventDefault();
    const previous=magnification;
    zoom(e.deltaY<0?1.2:1/1.2);
    if(magnification>1 && magnification!==previous) {
      actions.release();
      const delta=previous/magnification-1;
      panBy((e.offsetX-w/2)*delta,(e.offsetY-h/2)*delta);
    }
  };
  canvas.onpointerdown=e=>{
    if(drag || !e.isPrimary) return;
    canvas.setPointerCapture(e.pointerId);
    drag={id:e.pointerId,startX:e.clientX,startY:e.clientY,x:e.clientX,y:e.clientY,
      pan:pan||e.button!==0||e.shiftKey,moved:false};
  };
  canvas.onpointermove=e=>{
    if(!drag || drag.id!==e.pointerId) return;
    if(!drag.moved && Math.hypot(e.clientX-drag.startX,e.clientY-drag.startY)<4) return;
    drag.moved=true;
    const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
    drag.x=e.clientX;
    drag.y=e.clientY;
    if(drag.pan) {actions.release();panBy(dx,dy);}
    else {
      azimuth-=dx*.007;
      elevation=clamp(elevation+dy*.006,.25,1.46);
    }
    actions.redraw();
  };
  canvas.onpointerup=e=>{
    if(!drag || drag.id!==e.pointerId) return;
    if(!drag.moved && !e.button) {
      const id=overlay.hit(e.offsetX,e.offsetY);
      if(id) actions.select(id);
    }
    drag=null;
  };
  canvas.onpointercancel=canvas.onlostpointercapture=()=>{drag=null;};
  canvas.ondblclick=e=>{
    const id=overlay.hit(e.offsetX,e.offsetY);
    if(id) {actions.select(id);actions.follow(id);}
    else {
      actions.release();
      panBy(w/2-e.offsetX,h/2-e.offsetY);
      zoom(1.7);
    }
  };
  reset();
  return {paint,reset,zoom,focus,fitArea(points){area=points;actions.redraw();},orient(){azimuth=0;actions.redraw();}};
}
