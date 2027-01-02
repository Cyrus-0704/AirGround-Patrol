import * as T from '/assets/three.module.js';

// Each of the 20 rows is one cluster. Instance IDs match simulator rack IDs.
const bay = 8.25;
const step = 2.18;
const positions = Array.from({length:100}, (_,i) => {
  const zone = Math.floor(i / 25), row = Math.floor(i / 5) % 5;
  return new T.Vector3((zone - 1.5) * bay + (i % 5 - 2) * 1.35, row * .13, (2 - row) * step);
});
const rotation = new T.Quaternion();
const matrix = new T.Matrix4();
const point = new T.Vector3();
const frame = new T.BoxGeometry(1,1,1);
const paint = hex => new T.MeshBasicMaterial({color:hex});
const metal = (color, options = {}) =>
  new T.MeshStandardMaterial({color,roughness:.62,metalness:.18,...options});

function texture(draw) {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  draw(c.getContext('2d'));
  const tex = new T.CanvasTexture(c);
  tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function grille(ctx) {
  ctx.fillStyle = '#16202d';
  ctx.fillRect(0,0,512,512);
  for (let i=0; i<8; i++) {
    const y = 9+i*62;
    const rib = ctx.createLinearGradient(0,y,0,y+54);
    rib.addColorStop(0,'#687c94');
    rib.addColorStop(.12,'#354353');
    rib.addColorStop(.72,'#243140');
    rib.addColorStop(1,'#111822');
    ctx.fillStyle = rib;
    ctx.fillRect(10,y,492,57);
    ctx.fillStyle = '#101720';
    for (let j=0; j<18; j++) ctx.fillRect(50+j*20,y+13,12,33);
    ctx.fillStyle = '#a3b2c0';
    ctx.fillRect(20,y+11,7,34);
    ctx.fillRect(485,y+11,7,34);
    ctx.fillStyle = '#8497a9';
    ctx.fillRect(431,y+19,22,13);
  }
}

function roof(ctx) {
  const shade = ctx.createLinearGradient(20,30,455,501);
  shade.addColorStop(0,'#a0afbf');
  shade.addColorStop(.5,'#8192a6');
  shade.addColorStop(1,'#5a6e87');
  ctx.fillStyle = shade;
  ctx.fillRect(0,0,512,512);
  ctx.strokeStyle = '#ced8e5';
  ctx.lineWidth = 6;
  ctx.strokeRect(8,8,496,496);
  ctx.fillStyle = '#445669';
  ctx.fillRect(34,126,444,248);
  for (const x of [147,365]) {
    ctx.fillStyle = '#1f2b3a';
    ctx.beginPath();
    ctx.arc(x,250,96,0,Math.PI*2);
    ctx.fill();
    ctx.strokeStyle = '#687f97';
    for (let i=16; i<100; i+=15) {
      ctx.beginPath();
      ctx.arc(x,250,i,0,Math.PI*2);
      ctx.stroke();
    }
    ctx.fillStyle = '#8496ac';
    ctx.fillRect(x-4,152,8,196);
    ctx.fillRect(x-98,246,196,8);
  }
  ctx.fillStyle = '#354252';
  for (const x of [30,466]) for (const y of [35,463]) ctx.fillRect(x,y,15,15);
}

function deck(ctx) {
  ctx.fillStyle = '#435369';
  ctx.fillRect(0,0,512,512);
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#314154';
  for (let i=0;i<=512;i+=32) {
    ctx.beginPath();
    ctx.moveTo(i,0);
    ctx.lineTo(i,512);
    ctx.moveTo(0,i);
    ctx.lineTo(512,i);
    ctx.stroke();
  }
  ctx.strokeStyle = '#8296ad';
  ctx.strokeRect(7,7,498,498);
  ctx.fillStyle = '#adc0d2';
  for (const x of [16,490]) {
    for (let y=20; y<492; y+=18) ctx.fillRect(x,y,5,10);
  }
}

function machinery(scene) {
  // Mapped panels and colors are shared across racks. Only the luminaires change.
  function boxes(points, dimensions, offsets, material) {
    const mesh = new T.InstancedMesh(frame,material,points.length);
    const scale = new T.Vector3(...dimensions);
    points.forEach((p,i) => {
      point.set(p.x+offsets[0],p.y+offsets[1],p.z+offsets[2]);
      mesh.setMatrixAt(i,matrix.compose(point,rotation,scale));
    });
    scene.add(mesh);
    return mesh;
  }
  const islands = Array.from({length:4}, (_,i)=>new T.Vector3((i-1.5)*bay,0,0));
  const aisles = positions.filter((p,i)=>i%5===2);
  const steel = metal(0x687e96), dark = metal(0x283646);
  const deckMat = metal(0xffffff,{map:texture(deck)});
  boxes(islands,[7.78,.35,11.15],[0,-.39,0],dark);
  boxes(islands,[7.75,.035,11.13],[0,-.222,0],paint(0x8ca1bd));
  boxes(islands,[7.78,.20,11.12],[0,-.113,0],[steel,steel,deckMat,steel,steel,steel]);
  boxes(aisles,[6.98,.19,1.30],[0,.082,0],metal(0x26384d));
  boxes(aisles,[6.98,.043,.028],[0,.135,.657],paint(0x8396ad));
  boxes(aisles,[6.95,.043,.028],[0,.135,-.657],paint(0x8396ad));
  const shadowTex = texture(ctx => {
    const gradient = ctx.createRadialGradient(256,256,90,256,256,254);
    gradient.addColorStop(0,'#000d');
    gradient.addColorStop(1,'#0000');
    ctx.fillStyle = gradient;
    ctx.fillRect(0,0,512,512);
  });
  const shadow = new T.MeshBasicMaterial({map:shadowTex,transparent:true,depthWrite:false});
  boxes(positions,[2.05,.003,1.94],[0,.187,0],shadow);
  boxes(positions,[1.11,.10,.98],[0,.228,0],dark);
  const face = metal(0xffffff,{map:texture(grille),metalness:.03});
  const top = metal(0xffffff,{map:texture(roof),metalness:.04});
  const racks = boxes(positions,[1.13,1.55,.98],[0,1.03,0],[dark,dark,top,dark,face,face]);
  for (const x of [-.55,.55])
    boxes(positions,[.049,1.57,1.02],[x,1.03,0],steel);
  boxes(positions,[1.13,.07,1.01],[0,1.79,0],[steel,steel,top,steel,steel,steel]);
  const lights = [
    boxes(positions,[.976,.128,.11],[0,1.779,.473],paint(0xffffff)),
    boxes(positions,[.976,.128,.11],[0,1.779,-.473],paint(0xffffff)),
    boxes(positions,[.112,1.23,.032],[.401,1.02,.495],paint(0xffffff)),
    boxes(positions,[.112,1.23,.032],[-.401,1.02,-.495],paint(0xffffff))
  ];
  const focus = new T.Mesh(new T.BoxGeometry(1.21,1.75,1.09),
    new T.MeshBasicMaterial({color:0x83ffdb,transparent:true,opacity:.22,depthWrite:false}));
  const outline = new T.LineSegments(new T.EdgesGeometry(focus.geometry),
    new T.LineBasicMaterial({color:0xb9ffec,transparent:true,opacity:.93,depthTest:false}));
  outline.renderOrder = 4;
  focus.add(outline);
  const hover = new T.LineSegments(outline.geometry,new T.LineBasicMaterial({color:0xffffff}));
  focus.visible = hover.visible = false;
  scene.add(focus,hover);
  function mark(mesh,id) {
    mesh.visible = !!positions[id];
    if (mesh.visible) {
      mesh.position.copy(positions[id]);
      mesh.position.y += 1.04;
    }
  }
  const idle = new T.Color(0x91b7df), offline = new T.Color(0x566577);
  const failed = new T.Color(0xff574c), running = new T.Color(0x6bffcf);
  const dim = new T.Color(0x15ad8c), color = new T.Color();
  return {
    racks, islands,
    hover(id) { mark(hover,id); },
    update(snapshot,id) {
      mark(focus,id);
      for (let i=0;i<100;i++) {
        const row = snapshot?.racks?.[i];
        color.copy(!row ? offline : row.failed ? failed : row.running ? dim : idle);
        if (row?.running && !row.failed) color.lerp(running,Math.sqrt(row.running/100));
        for (const mesh of lights) mesh.setColorAt(i,color);
      }
      for (const mesh of lights) mesh.instanceColor.needsUpdate = true;
    }
  };
}

export function createRoom(host,controls) {
  const renderer = new T.WebGLRenderer({antialias:true,alpha:true,powerPreference:'low-power'});
  const canvas = renderer.domElement;
  canvas.className = 'twinCanvas';
  canvas.tabIndex = 0;
  canvas.setAttribute('role','application');
  canvas.setAttribute('aria-label','虚拟 GPU 机房。拖拽旋转，滚轮缩放，方向键选机架，回车聚焦，Home 复位。');
  host.prepend(canvas);
  const camera = new T.OrthographicCamera(-1,1,1,-1,.1,200);
  const scene = new T.Scene();
  scene.add(new T.HemisphereLight(0xe4edff,0x566679,2));
  const key = new T.DirectionalLight(0xfff8ed,2.1);
  key.position.set(-8,21,9);
  const rim = new T.DirectionalLight(0x8abfff,1.6);
  rim.position.set(9,4,-6);
  scene.add(key,rim);
  const bank = machinery(scene);
  const ray = new T.Raycaster();
  const pointer = new T.Vector2();
  const target = new T.Vector3();
  const labels = bank.islands.map(() => {
    const tag = document.createElement('div');
    tag.className = 'twinZone';
    host.append(tag);
    return tag;
  });
  let yaw, elevation, zoom, width, height, scale;
  let active = false, raf = 0, grab = null, selected = -1, hovered = -1;
  const clamp = T.MathUtils.clamp;

  function invalidate() {
    if (active && !raf) raf = requestAnimationFrame(draw);
  }
  function draw() {
    raf = 0;
    if (!active || !width || !height) return;
    const margin = height > 350 ? 48 : 34;
    const cos = Math.cos(yaw), sin = Math.sin(yaw);
    const hor = Math.cos(elevation), vert = Math.sin(elevation);
    const dx = 33.5 * Math.abs(cos) + 11.8 * Math.abs(sin);
    const dy = (33.5 * Math.abs(sin) + 11.8 * Math.abs(cos)) * vert + 3.1 * hor;
    scale = zoom * Math.min((width-18)/dx,(height-margin)/dy);
    camera.left = -width/(2*scale);
    camera.right = -camera.left;
    camera.top = (height+margin*.55)/(2*scale);
    camera.bottom = camera.top-height/scale;
    camera.position.set(sin*hor,vert,cos*hor).multiplyScalar(78).add(target);
    camera.lookAt(target);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    renderer.render(scene,camera);

    const used = [];
    bank.islands.forEach((p,i) => {
      const tag = labels[i];
      point.set(p.x,1.9,p.z).project(camera);
      const x = (point.x+1)*width/2;
      const y = (1-point.y)*height/2 - scale*(5.05*Math.abs(cos)+3.25*Math.abs(sin))*vert-5;
      const half = tag.offsetWidth/2;
      const collision = used.some(([a,b]) => Math.abs(x-a)<half*2+6 && Math.abs(y-b)<28);
      const hidden = x < half || x > width-half || y < 18 || y > height || collision;
      tag.style.visibility = hidden ? 'hidden' : 'visible';
      if (!hidden) {
        tag.style.left = x+'px';
        tag.style.top = y+'px';
        used.push([x,y]);
      }
    });
  }
  function reset() {
    yaw = .105;
    elevation = .74;
    zoom = 1;
    target.set(0,.95,0);
    invalidate();
  }
  function resize() {
    if (!active || !host.clientWidth || !host.clientHeight) return;
    width = host.clientWidth;
    height = host.clientHeight;
    renderer.setPixelRatio(Math.min(2,Math.max(1.35,devicePixelRatio),2200/width));
    renderer.setSize(width,height,false);
    invalidate();
  }
  function hit(e) {
    const box = canvas.getBoundingClientRect();
    pointer.set((e.clientX - box.left)/box.width*2-1,1-(e.clientY-box.top)/box.height*2);
    ray.setFromCamera(pointer,camera);
    return ray.intersectObject(bank.racks,false)[0]?.instanceId ?? -1;
  }
  function highlight(id,e) {
    if (hovered !== id) {
      hovered = id;
      bank.hover(id);
      invalidate();
    }
    canvas.classList.toggle('overRack',id >= 0);
    controls.hover(id,e);
  }
  function focus(id) {
    if (!positions[id]) return;
    target.copy(positions[id]);
    target.y += 1;
    zoom = 2.45;
    highlight(-1);
    invalidate();
  }
  function magnify(factor) {
    zoom = clamp(zoom*factor,.70,5);
    if (zoom <= 1) target.set(0,.95,0);
    highlight(-1);
    invalidate();
  }
  canvas.onwheel = e => {
    e.preventDefault();
    magnify(Math.exp(-clamp(e.deltaY,-140,140)*.0016));
  };
  canvas.oncontextmenu = e => e.preventDefault();
  canvas.onpointerdown = e => {
    if (grab) return;
    canvas.setPointerCapture(e.pointerId);
    grab = {x:e.clientX,y:e.clientY,id:e.pointerId,moved:false,pan:e.shiftKey || e.button===2};
  };
  canvas.onpointermove = e => {
    if (!grab) {
      highlight(hit(e),e);
      return;
    }
    if (grab.id !== e.pointerId) return;
    const dx = e.clientX-grab.x, dy = e.clientY-grab.y;
    if (!grab.moved && Math.hypot(dx,dy)<3) return;
    grab.moved = true;
    grab.x = e.clientX;
    grab.y = e.clientY;
    highlight(-1);
    canvas.classList.add('grabbing');
    if (grab.pan) {
      target.x = clamp(target.x-(dx*Math.cos(yaw)+dy*Math.sin(yaw))/scale,-17,17);
      target.z = clamp(target.z+(dx*Math.sin(yaw)-dy*Math.cos(yaw))/scale,-7,7);
    } else {
      yaw -= dx*.009;
      elevation = clamp(elevation+dy*.007,.31,1.47);
    }
    invalidate();
  };
  canvas.onpointerup = e => {
    if (grab && !grab.moved && e.button===0) {
      const id = hit(e);
      if (id >= 0) controls.select(id);
    }
    grab = null;
    canvas.classList.remove('grabbing');
  };
  canvas.onlostpointercapture = () => {
    grab = null;
    canvas.classList.remove('grabbing');
  };
  canvas.onpointerleave = () => highlight(-1);
  canvas.ondblclick = e => focus(hit(e));
  canvas.onkeydown = e => {
    const move = {ArrowLeft:-1,ArrowRight:1,ArrowUp:5,ArrowDown:-5};
    if (move[e.key]) controls.select(clamp(Math.max(0,selected)+move[e.key],0,99));
    else if (e.key==='Home') reset();
    else if (e.key==='Enter') focus(selected);
    else if (e.key==='+' || e.key==='=') magnify(1.3);
    else if (e.key==='-') magnify(1/1.3);
    else return;
    e.preventDefault();
  };
  canvas.addEventListener('webglcontextlost',e => {e.preventDefault(); controls.fallback();});
  new ResizeObserver(resize).observe(host);
  reset();
  return {
    reset, magnify, focus,
    show(value) {
      if (active === value) return;
      active = value;
      if (active) resize();
      else {
        cancelAnimationFrame(raf);
        raf = 0;
        grab = null;
        highlight(-1);
      }
    },
    update(s,id) {
      selected = id;
      bank.update(s,id);
      labels.forEach((tag,i) => {
        const group = s?.racks?.slice(i*25,i*25+25);
        const busy = group?.reduce((n,r)=>n+r.running,0);
        const failed = group?.reduce((n,r)=>n+r.failed,0);
        tag.classList.toggle('outage',!!failed);
        const label = failed ? failed+' 故障' : busy == null ? '—' : (busy/25).toFixed(1)+'%';
        tag.textContent = '区 0'+(i+1);
        const load = document.createElement('span');
        load.textContent = '   '+label;
        tag.append(load);
      });
      invalidate();
    }
  };
}
