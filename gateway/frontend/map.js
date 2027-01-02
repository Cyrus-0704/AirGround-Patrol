import {height, world, halfExtent, towers, villages, riverX, riverWidth, lakes, routeTarget, targetLabel} from '/assets/terrain.js';
import {routeHint,routeLayers} from '/assets/route-layers.js';
import {icon,notify,drone} from './ui.js';
import {ids,colors} from '/assets/fleet.js';
import {stationLabel} from '/assets/stations.js';
import {drawNavigation,fixedLane,paired,rescueLane,showRescue} from './navigation.js';

const bound = (v, min, max) => Math.min(max, Math.max(min, v));
const TAU = 2 * Math.PI;

// Cache hillshade once, using the same terrain function as the camera scene.
function relief() {
  const bitmap = document.createElement('canvas');
  const w = bitmap.width = 1600, h = bitmap.height = 900;
  const ctx = bitmap.getContext('2d');
  const image = ctx.createImageData(w, h);
  const heights = new Float32Array(w * h);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) heights[j * w + i] = height((i - w / 2) * 9, (j - h / 2) * 9);
  }
  let seed = 123456;
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  for (let j = 1; j < h - 1; j++) {
    for (let i = 1; i < w - 1; i++) {
      const k = j * w + i, y = heights[k];
      const east = (heights[k + 1] - heights[k - 1]) / 18;
      const south = (heights[k + w] - heights[k - w]) / 18;
      const light = (.76*east + .58*south + .49) / Math.hypot(east, south, .9);
      const forest = Math.sin(i / 7 + Math.sin(j / 4)) * Math.cos(j / 15 - Math.cos(i / 9));
      const texture = (random() + random() - 1) * 14 + forest * 4;
      const line = Math.floor(y / 25);
      const edge = Math.floor(heights[k + 1] / 25) !== line || Math.floor(heights[k + w] / 25) !== line;
      const contour = edge ? (line % 4 === 0 ? 29 : 13) : 0;
      const shade = light * 30 + texture + contour;
      const summit = bound((y - 45) / 480, 0, 1);
      // Keep ridges continuous across the boundary, then dim the surrounding terrain.
      const outside = Math.max(Math.abs(i-w/2),Math.abs(j-h/2))*9 - halfExtent;
      const t = bound(outside/670,0,1);
      const fade = 1 - .65*t*t*(3-2*t);
      const px = k * 4;
      image.data[px] = 8 + (4 + shade * .85 + summit * 58)*fade;
      image.data[px + 1] = 15 + (30 + shade * 1.15 + summit * 39)*fade;
      image.data[px + 2] = 19 + (25 + shade + summit * 37)*fade;
      image.data[px + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  return bitmap;
}

export function patrolMap(canvas, mini, select) {
  let terrain, helicopter, towerAngle;
  let model = world, zoom = 1, center = [0, 0], drag = null;
  const scope=routeLayers(['routes','pilotCorridors'],colors,redraw,locateArea);
  let pendingArea=null;
  const showRoute=i=>scope.visible(i+1);
  let planes = [], selected = 1, incidents = [], trails = ids.map(()=>[]), run = '';
  let scale = 1, markers = [];
  const space=canvas.parentElement;
  const toolbar=space.querySelector('.mapTools');
  const view=document.createElement('div');
  view.className='mapViewMode';
  view.innerHTML='<button id="view3d" aria-pressed="true">3D</button><button id="view2d" aria-pressed="false">2D</button>';
  const north=document.createElement('button');
  north.className='mapNorth';
  north.innerHTML='<span>N</span>';
  north.title='恢复北向';
  north.setAttribute('aria-label',north.title);
  const hint=document.createElement('div');
  hint.className='mapDepthNote';
  const follow=document.createElement('button');
  follow.id='mapFollow';
  follow.innerHTML=icon('pilot');
  follow.title='跟随选中的设备';
  follow.setAttribute('aria-label',follow.title);
  toolbar.insertBefore(follow,document.getElementById('recenter'));
  const orbit=document.createElement('button');
  orbit.id='mapPan';
  orbit.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v18M3 12h18M9 6l3-3 3 3m-6 12 3 3 3-3M6 9l-3 3 3 3m12-6 3 3-3 3"/></svg>';
  orbit.title='切换平移与旋转';
  orbit.setAttribute('aria-label',orbit.title);
  orbit.setAttribute('aria-pressed','false');
  toolbar.append(orbit);
  space.append(view,north,hint);
  const label=space.querySelector('.mapLegend span');
  const [use3d,use2d]=view.children;
  const canvas3D=document.createElement('canvas');
  canvas3D.id='terrain3d';
  canvas3D.tabIndex=0;
  canvas3D.setAttribute('aria-label','三维巡检沙盘，左拖旋转，右拖平移，滚轮缩放，双击聚焦');
  canvas3D.title='左拖旋转 · 右拖或 Shift 拖动平移 · 滚轮缩放 · 双击聚焦';
  const marks=document.createElement('canvas');
  marks.id='mapAnnotations';
  marks.setAttribute('aria-hidden','true');
  canvas.before(canvas3D,marks);
  let spatial=true,mesh=null,scheduled=false,followId=0,visible=true,loading=false;
  function fallback(error) {
    if (use3d.disabled) return;
    console.warn('3D terrain unavailable',error);
    use3d.disabled=true;
    use3d.title='三维渲染不可用';
    switchView(false);
    notify('三维地形不可用，已切换到二维地图');
  }
  async function mount() {
    if (loading || use3d.disabled || mesh || !spatial) return;
    loading=true;
    try {
      const {createTerrain}=await import('./map3d.js');
      mesh=createTerrain(canvas3D,marks,{colors,select,follow:focus,release:()=>{followId=0;},redraw,fallback});
      if(pendingArea){mesh.fitArea(pendingArea);pendingArea=null;}
      redraw();
    } catch (err) { fallback(err); }
    finally { loading=false; }
  }
  function switchView(next) {
    spatial=next && !use3d.disabled;
    space.classList.toggle('spatial',spatial);
    canvas.hidden=spatial;
    marks.hidden=canvas3D.hidden=north.hidden=orbit.hidden=hint.hidden=!spatial;
    use3d.setAttribute('aria-pressed',String(spatial));
    use2d.setAttribute('aria-pressed',String(!spatial));
    redraw();
  }
  function locateArea(list,followSelection=false) {
    if (!list.length) return;
    if(followSelection) {focus(list[0]);return;}
    followId=0;
    if(list.length===model.routes.length) {
      center=[0,0];zoom=1;pendingArea=null;
      mesh?.reset();redraw();return;
    }
    const points=[];
    for(const id of list) {
      const region=model.sectors?.[id-1]?.[0];
      if(!region)points.push(...model.routes[id-1]||[]);
      else {
        const {x,z,r,rx=r,rz=r}=region;
        for(const a of [-1,1])for(const b of [-1,1])
          points.push([bound(x+a*rx,-halfExtent,halfExtent),bound(z+b*rz,-halfExtent,halfExtent)]);
      }
    }
    if(!points.length)return;
    const xs=points.map(p=>p[0]),zs=points.map(p=>p[1]);
    const left=Math.min(...xs),right=Math.max(...xs),top=Math.min(...zs),bottom=Math.max(...zs);
    center=[(left+right)/2,(top+bottom)/2];
    const w=space.clientWidth||innerWidth*.68,h=space.clientHeight||innerHeight*.5;
    zoom=bound(Math.min((w-134)/(right-left+240),(h-118)/(bottom-top+240))*
        halfExtent*2.18/Math.min(w,h),1,10);
    if(mesh)mesh.fitArea(points);
    else pendingArea=points;
    redraw();
  }
  function focus(id) {
    const target=planes.find(p=>p.id===id);
    if (!target) return;
    followId=id;
    pendingArea=null;
    center=[target.x,target.z];
    zoom=Math.max(zoom,3.4);
    mesh?.focus();
    redraw();
  }
  function redraw() {
    if (scheduled || document.hidden) return;
    scheduled=true;
    requestAnimationFrame(()=>{
      scheduled=false;
      if (document.hidden) return;
      if (mini.clientWidth) draw(mini,true);
      if (!visible || !space.clientWidth || !space.clientHeight) return;
      const target=planes.find(p=>p.id===followId);
      if (target) center=[target.x,target.z];
      follow.disabled=!planes.length;
      follow.setAttribute('aria-pressed',String(!!target));
      const active=planes.find(p=>p.id===selected);
      const fixed=fixedLane(model,selected-1) && !active?.navigation;
      const corridor=fixed && model.corridor;
      space.classList.toggle('hasCorridor',!!corridor);
      space.style.setProperty('--lane',scope.mode==='selected'?colors[selected-1]:'#e4effb');
      if (scope.mode==='custom') {
        const chosen=ids.filter(id=>scope.visible(id));
        const inZone=chosen.filter(id=>rescueLane(model,id-1));
        if(inZone.length===chosen.length) {
          const progress=inZone.reduce(([n,m],id)=>{
            const nav=planes.find(p=>p.id===id)?.navigation;
            return [n+(nav?.visited||0),m+(nav?.cells||0)];
          },[0,0]);
          label.textContent=progress[1]?'搜救 · 已查 '+progress.join('/')+' 格':'搜救空域';
        } else if(chosen.every(id=>fixedLane(model,id-1))) {
          label.textContent=model.corridor?'巡检航道 · 离地 '+model.corridor.floor+'–'+model.corridor.ceiling+' m':'巡检航道';
        } else label.textContent='显示 '+chosen.length+' 台设备的巡检区域';
      } else if (rescueLane(model,selected-1) && showRoute(selected-1) && !active?.station && !active?.corridor?.free) {
        const {name,floor,ceiling}=model.rescueZone;
        const nav=active?.navigation;
        label.textContent=name+' · 离地 '+floor+'–'+ceiling+' m'+
          (nav?.cells?' · 已查 '+nav.visited+'/'+nav.cells+' 格':'');
      } else if (model.sectors && !fixed) label.textContent=scope.mode==='none' ? '已隐藏导航' :
        active && (active.mode==='AUTO' || active.station || active.ground || active.mode==='EMERGENCY') ?
          routeHint(active) || '自主搜索' : '搜索区域与当前目标';
      else if (active?.corridor?.free || active?.station || active?.ground) label.textContent=routeHint(active);
      else if (active?.corridor?.rejoining) label.textContent=routeHint(active)+' · 离地 '+Number(active.corridor.floor.toFixed(1))+'–'+active.corridor.ceiling+' m';
      else label.textContent=scope.mode==='none' ? (corridor?'已隐藏 · 限飞仍生效':'已隐藏航线') :
        corridor ? '宽 '+corridor.halfWidth*2+' m · 离地 '+corridor.floor+'–'+corridor.ceiling+' m' : '预设航线';
      if (!spatial) { draw(canvas,false); return; }
      if (!mesh) { mount(); return; }
      const pan=orbit.getAttribute('aria-pressed')==='true';
      let mapView;
      try {
        mapView=mesh.paint({model,run,planes,helicopter,towerAngle,incidents,selected,trails,showRoute,target,pan,custom:scope.mode==='custom'});
      } catch (error) {
        fallback(error);
        return;
      }
      north.firstChild.style.transform='rotate('+mapView.north+'deg)';
      const note=(target ? '跟随 '+drone(target.id)+(corridor && target.corridor && !target.corridor.free?' · 横向余量 '+Math.round(target.corridor.margin)+' m':'')
        : pan?'拖动平移':'拖动旋转')+' · '+mapView.scale;
      if(hint.textContent!==note) hint.textContent=note;
    });
  }
  use3d.onclick=()=>switchView(true);
  use2d.onclick=()=>switchView(false);
  north.onclick=()=>mesh?.orient();
  follow.onclick=()=>{
    if(followId) {followId=0;redraw();}
    else focus(selected);
  };
  orbit.onclick=()=>{
    orbit.setAttribute('aria-pressed',String(orbit.getAttribute('aria-pressed')!=='true'));
    redraw();
  };
  document.addEventListener('visibilitychange',redraw);
  new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;redraw();}).observe(space);
  switchView(true);
  function draw(el, inset) {
    const w = el.clientWidth, h = el.clientHeight;
    if (!w || !h) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const width = Math.round(w * dpr), depth = Math.round(h * dpr);
    if (el.width !== width || el.height !== depth) {
      el.width = width;
      el.height = depth;
    }
    const ctx = el.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const active = planes.find(plane => plane.id === selected);
    const factor = Math.min(w, h) / (halfExtent*2.18) * (inset && active ? 2.7 : inset ? 1 : zoom);
    const [cx, cz] = inset ? active ? [active.x,active.z] : model.base : center;
    const x = n => w / 2 + (n - cx) * factor, z = n => h / 2 + (n - cz) * factor;
    if (!inset) {
      scale = factor;
      markers = [];
    }
    ctx.fillStyle = '#101d22';
    ctx.fillRect(0, 0, w, h);
    terrain ??= relief();
    ctx.drawImage(terrain, x(-7200), z(-4050), 14400 * factor, 8100 * factor);
    function line(points, color, size, dash = [], close = false) {
      if (!points.length) return;
      ctx.beginPath();
      points.forEach(([a,b], i) => i ? ctx.lineTo(x(a), z(b)) : ctx.moveTo(x(a), z(b)));
      if (close) ctx.closePath();
      ctx.strokeStyle = color;
      ctx.lineWidth = size;
      ctx.setLineDash(dash);
      ctx.lineJoin = 'round';
      ctx.stroke();
      ctx.setLineDash([]);
    }
    function circle(a, b, radius, fill, stroke, size = 1) {
      ctx.beginPath();
      ctx.arc(a, b, radius, 0, TAU);
      ctx.fillStyle = fill;
      ctx.fill();
      if (stroke) {
        ctx.lineWidth = size;
        ctx.strokeStyle = stroke;
        ctx.stroke();
      }
    }
    const labels = [[0,0,375,61],[0,h-59,w>650?480:335,h],[w-64,h-202,w,h],[w-55,0,w,66]];
    const pads=model.stations || [{x:model.base[0],z:model.base[1],name:'起降平台'}];
    const garages=model.roverStations || [];
    // Reserve markers before placing labels, especially at takeoff.
    for (const site of [...pads,...garages]) {
      const a=x(site.x),b=z(site.z);
      labels.push([a-9,b-9,a+9,b+9]);
    }
    for (const p of planes) {
      const a=x(p.x),b=z(p.z);
      labels.push([a-16,b-17,a+16,b+17]);
    }
    function label(a,b,text,color,background = '#0c1118ef',anchor) {
      if (a < -24 || a > w+24 || b < -20 || b > h+20) return;
      ctx.font = '600 12px "Segoe UI","Microsoft YaHei UI",sans-serif';
      const labelWidth = ctx.measureText(text).width + 14;
      let slot;
      for (const dy of [0,-24,24,-48,48,-72,72]) {
        for (const dx of [0,-labelWidth-32,labelWidth+12]) {
          const left = bound(a+dx,6,w-labelWidth-6), top = bound(b+dy,13,h-15);
          if (labels.some(([x1,y1,x2,y2]) => left+labelWidth+4>x1 && left<x2+4 && top+12>y1 && top-12<y2)) continue;
          slot=[left,top]; break;
        }
        if (slot) break;
      }
      if (!slot) return;
      [a,b]=slot;
      labels.push([a,b-10,a+labelWidth,b+11]);
      if (anchor) {
        const [ax,ay] = anchor;
        const tx = bound(ax,a,a+labelWidth), ty = bound(ay,b-10,b+11);
        if (Math.hypot(tx-ax,ty-ay) > 24) {
          ctx.beginPath();
          ctx.moveTo(ax,ay);
          ctx.lineTo(tx,ty);
          ctx.strokeStyle = color+'b0';
          ctx.lineWidth = 1;
          ctx.stroke();
        }
      }
      ctx.beginPath();
      ctx.roundRect(a,b-10,labelWidth,22,6);
      ctx.fillStyle = background;
      ctx.fill();
      ctx.strokeStyle = '#ffffff30';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.textAlign = 'left';
      ctx.fillStyle = color;
      ctx.fillText(text,a+7,b+4);
    }
    if (!inset) {
      for (let n = -7000; n <= 7000; n += 500) {
        line([[n,-4050],[n,4050]],'#bedad813',1);
        line([[-7200,n],[7200,n]],'#bedad813',1);
      }
      const a = halfExtent;
      line([[-a,-a],[a,-a],[a,a],[-a,a]],'#b8e5e074',1,[5,5],true);
    }
    const water = ctx.createLinearGradient(0,0,0,h);
    water.addColorStop(0,'#125679');
    water.addColorStop(.55,'#216d91');
    water.addColorStop(1,'#145376');
    const east = model.river.map(([a,b])=>[a+riverWidth(b),b]);
    const west = model.river.map(([a,b])=>[a-riverWidth(b),b]);
    for (const shore of [[...east,...west.reverse()], ...lakes.map(lake => lake.shore)]) {
      line(shore,'#0f344990',4,[],true);
      ctx.fillStyle = water;
      ctx.fill();
      line(shore,'#78c7e4ac',1,[],true);
    }
    line(model.road,'#122324',Math.max(3,17 * factor));
    if (model.songlinRoad?.length > 1) {
      line(model.songlinRoad,'#122324',Math.max(2.3,13 * factor));
      line(model.songlinRoad,'#d6c7a8cc',Math.max(1.1,7 * factor));
    }
    line(model.road,'#d6c7a8cc',Math.max(1.5,9 * factor));
    const mission=active?.mission || model.mission;
    line(towers,mission==='power'?'#ffd264':'#bcb28469',mission==='power'?2:1);
    if (mission==='power') towers.forEach(([tx,tz],i)=>{
      circle(x(tx),z(tz),inset?1.5:3,'#e5b957','#503923');
      if (!inset && i%8===0) label(x(tx)+6,z(tz),'T'+String(i+1).padStart(2,'0'),'#ffdc89');
    });
    for (const v of villages) {
      const size=Math.max(4,v.r*factor);
      circle(x(v.x),z(v.z),size,'#e0bc7566','#d9c48f');
      if (!inset && (mission==='slide'||zoom>1.7)) label(x(v.x)-45,z(v.z)-5,v.name,'#f1d59e');
    }
    if(showRescue(model,showRoute)) {
      const {west,east,north,south,name}=model.rescueZone;
      const points=[[west,north],[east,north],[east,south],[west,south]];
      ctx.fillStyle='#a0d1df13';
      ctx.fillRect(x(west),z(north),x(east)-x(west),z(south)-z(north));
      line(points,'#bce3ecce',inset?1:1.7,[7,5],true);
      if(!inset) label(x(west)+7,z(north)+15,name,'#cdeef6');
    }
    model.routes.forEach((route,i) => {
      if (!showRoute(i) || !fixedLane(model,i)) return;
      const color = colors[i];
      const start=model.homes?.[i] || model.base;
      const plane=planes.find(p=>p.id===i+1);
      const transfer=plane?.navigation || plane?.pad || plane?.reentry?null:plane?.corridor?.transfer;
      const entry=route[plane?.corridor?.entry]||route[0];
      const both=paired(model,i,showRoute), primary=!both || selected===i+1 || (!(i%2)&&selected!==i+2);
      if(model.corridor) {
        const band=model.corridor.halfWidth*2*factor;
        line(primary?[start,...route,route[0]]:[start,route[0]],color+(selected===i+1?'39':'1c'),band);
        if(transfer) line([transfer,entry],color+'39',band);
      }
      line([start,route[0]],color+'91',1.2,[3,5]);
      if(transfer) line([transfer,entry],color,1.5,[4,4]);
      if(primary) {
        line(route,'#12181c99',inset ? 1.8 : 3.5,[7,5],true);
        line(route,color+(selected === i+1 ? 'fa' : 'c9'),inset ? 1 : 1.9,[7,5],true);
      }
      if (!inset && primary) {
        route.forEach(([a,b]) => circle(x(a),z(b),selected===i+1 ? 3.1 : 2.4,'#0b1923',color,1.2));
        const anchor=route.reduce((p,q)=>Math.hypot(...p)>Math.hypot(...q)?p:q);
        label(x(anchor[0])+6,z(anchor[1])-11,'航线 '+String(i+1).padStart(2,'0'),color,'#0b1f29c9');
      }
    });
    trails.forEach((path,i) => {
      line(path,'#080f18aa',inset ? 2 : 4);
      line(path,colors[i],inset ? 1.3 : 2.5);
    });
    drawNavigation(ctx,{model,planes,selected,showRoute,helicopter},(a,b)=>[x(a),z(b)],labels,
      inset ? null : ([a,b],title,tint)=>label(a+12,b-13,title,tint,'#0b1821ef',[a,b]));
    const goal=active && !active.navigation && fixedLane(model,active.id-1) && showRoute(active.id-1) && active.mode!=='SWAP' && routeTarget(active,model.routes[active.id-1]);
    if(goal) {
      const a=x(goal[0]),b=z(goal[1]),tint=colors[active.id-1];
      if(active.reentry || active.mode==='DIVERT') line([[active.x,active.z],goal],tint,2,[5,4]);
      circle(a,b,inset?4:6,'#09151e',tint,2);
      circle(a,b,1.7,'#fff');
      if(!inset) label(a+11,b-12,targetLabel(active),tint,'#0b1821ef',[a,b]);
    }
    // Reserve labels for the active vehicle and its peers before placing station names.
    const ordered=[...planes].sort((a,b)=>(a.id===selected)-(b.id===selected));
    if (!inset) for (const p of [...ordered].reverse()) {
      const a=x(p.x), b=z(p.z);
      label(a+22,b-2,drone(p.id),colors[p.id-1],'#080e16f5',[a,b]);
    }
    function station(site,ground) {
      const {x:sx,z:sz,name}=site;
      const a=x(sx),b=z(sz),tint=ground?'#ffdb91':'#c0fff1';
      circle(a,b,inset?3:8,'#102328',tint,1.3);
      if (inset) return;
      ctx.font='bold 11px Consolas';
      ctx.textAlign='center';
      ctx.fillStyle=tint;
      ctx.fillText(ground?'G':'H',a,b+4);
      if (name!==active?.station || !goal) label(a+12,b+19,stationLabel(site,planes,selected,zoom>=2.5),tint,undefined,[a,b]);
    }
    for (const site of pads) station(site,false);
    for (const site of garages) station(site,true);
    if (!inset) {
      for (const item of incidents) {
        if (!item.position || item.run_id !== run) continue;
        const a = x(item.position[0]), b = z(item.position[2]);
        circle(a,b,9,'#ffac551f','#ff914359');
        circle(a,b,4,'#ffac55','#f6e7cd');
      }
    }
    // Draw the selected craft last when several vehicles share a landing pad.
    for (const p of ordered) {
      const a = x(p.x), b = z(p.z), color = colors[p.id-1];
      ctx.save();
      ctx.translate(a,b);
      ctx.rotate(p.yaw * Math.PI / 180);
      if (inset) ctx.scale(.55,.55);
      if (p.id === selected) {
        ctx.save();
        ctx.rotate((p.pan || 0) * Math.PI / 180);
        const beam = ctx.createRadialGradient(0,0,0,0,0,72);
        beam.addColorStop(0,color+'a8');
        beam.addColorStop(1,color+'00');
        ctx.beginPath();
        ctx.moveTo(0,0);
        ctx.arc(0,0,72,-2.31,-.83);
        ctx.fillStyle = beam;
        ctx.fill();
        ctx.restore();
        circle(0,0,18,color+'22',color);
      }
      ctx.beginPath();
      if (p.ground) ctx.roundRect(-7,-10,14,20,3);
      else {
        ctx.moveTo(0,-13);
        ctx.lineTo(9,10);
        ctx.lineTo(0,6);
        ctx.lineTo(-9,10);
      }
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.strokeStyle = '#08141e';
      ctx.lineWidth = 2;
      ctx.fill();
      ctx.stroke();
      ctx.restore();
      if (!inset) markers.push([p.id,a,b]);
    }
    if (inset) {
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.font = 'bold 11px "Segoe UI",sans-serif';
      ctx.fillText('N',w-13,16);
      return;
    }
    const bodies = [{name:'云杉湖',x:riverX(454),z:454}, ...lakes];
    for (const lake of bodies) {
      const a=x(lake.x),b=z(lake.z);
      if (a>0 && a<w && b>0 && b<h) label(a-27,b+20,lake.name,'#b9e8ff','#0a2538d9',[a,b]);
    }
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 12px "Segoe UI",sans-serif';
    circle(w-32,35,24,'#080e17d9','#ffffff44');
    ctx.fillStyle = '#ffffff';
    ctx.fillText('N',w-32,25);
    ctx.beginPath();
    ctx.moveTo(w-32,29);
    ctx.lineTo(w-25,50);
    ctx.lineTo(w-32,46);
    ctx.lineTo(w-39,50);
    ctx.closePath();
    ctx.fill();
    const metres = zoom > 5 ? 100 : zoom > 2 ? 250 : 500;
    const length = metres * factor;
    ctx.shadowBlur = 4;
    ctx.shadowColor = '#000';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(18,h-57,length,2);
    ctx.fillRect(18,h-61,1,6);
    ctx.fillRect(18+length,h-61,1,6);
    ctx.textAlign = 'left';
    ctx.fillText(metres+' m',18,h-65);
    ctx.shadowBlur = 0;
  }
  function changeZoom(step,position) {
    followId=0;
    const previous = zoom;
    zoom = bound(zoom * step,1,10);
    if (position && zoom !== previous) {
      const delta = (1-previous/zoom)/scale;
      center = center.map((v,i) => bound(v+position[i]*delta,-halfExtent,halfExtent));
    }
    if (zoom === 1) center = [0,0];
    redraw();
  }
  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    changeZoom(e.deltaY < 0 ? 1.2 : 1/1.2,[e.offsetX-canvas.clientWidth/2,e.offsetY-canvas.clientHeight/2]);
  },{passive:false});
  canvas.onpointerdown = e => {
    canvas.setPointerCapture(e.pointerId);
    drag = {x:e.clientX,z:e.clientY,center:[...center]};
  };
  canvas.onpointermove = e => {
    if (!drag) return;
    followId=0;
    center = [bound(drag.center[0] - (e.clientX-drag.x)/scale,-halfExtent,halfExtent),
              bound(drag.center[1] - (e.clientY-drag.z)/scale,-halfExtent,halfExtent)];
    redraw();
  };
  canvas.onpointerup = e => {
    if (drag && Math.hypot(e.clientX-drag.x,e.clientY-drag.z)<4) {
      const found = [...markers].reverse().find(([,a,b]) => Math.hypot(a-e.offsetX,b-e.offsetY)<21);
      if (found) select(found[0]);
    }
    drag = null;
  };
  canvas.onpointercancel = () => { drag = null; };
  const magnify=step=>spatial ? mesh?.zoom(step) : changeZoom(step);
  document.getElementById('zoomIn').onclick = () => magnify(1.4);
  document.getElementById('zoomOut').onclick = () => magnify(1/1.4);
  document.getElementById('recenter').onclick = () => {
    followId=0;
    pendingArea=null;
    orbit.setAttribute('aria-pressed','false');
    mesh?.reset();
    changeZoom(.1);
  };
  const observer = new ResizeObserver(redraw);
  observer.observe(space);
  observer.observe(mini);
  redraw();
  return {
    focus,
    world(message) {
      model = message;
      scope.setCount(model.routes.length,model.mission);
      redraw();
    },
    events(list) { incidents = list.slice(0,12); redraw(); },
    update(id, data) {
      if (run !== data?.run_id) {
        run = data?.run_id;
        trails = ids.map(()=>[]);
        followId=0;
      }
      if (followId && selected!==id) followId=id;
      selected = id;
      helicopter=data?.helicopter;
      towerAngle=data?.scene?.tower_angle;
      scope.select(id);
      planes = (data?.uavs || []).filter(p=>ids.includes(p.id));
      for (const p of planes) {
        const path = trails[p.id-1];
        const last = path.at(-1);
        if (!last || Math.hypot(last[0]-p.x,last[1]-p.z,last[2]-p.y)>4) {
          path.push([p.x,p.z,p.y]);
          if (path.length > 700) path.shift();
        }
      }
      redraw();
    }
  };
}
