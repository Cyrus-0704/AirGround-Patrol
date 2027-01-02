// Project the current telemetry into either canvas. Only the target estimate from
// navigation is shown. The scene's animal and person coordinates are never read.
import {routeTarget,targetLabel} from '/assets/terrain.js';
import {colors,rescueIds,isGround} from '/assets/fleet.js';

export const rescueLane=(model,i)=>model.rescueZone && rescueIds.includes(i+1);
export const showRescue=(model,showRoute)=>model.rescueZone && rescueIds.some(id=>showRoute(id-1));
export const fixedLane=(model,i)=>!isGround(i+1) && !rescueLane(model,i) && model.routes[i]?.length>1;
export const paired=(model,i,showRoute)=>!!model.sectors && fixedLane(model,i^1) && showRoute(i^1);

export function drawNavigation(ctx,{model,planes,selected,showRoute,helicopter},project,reserved,caption) {
  ctx.save();
  function reserve([x,y],r) {
    reserved.push([x-r,y-r,x+r,y+r]);
  }
  function segment(from,to,tint) {
    ctx.beginPath();
    ctx.moveTo(...from);
    ctx.lineTo(...to);
    ctx.lineWidth=1.8;
    ctx.strokeStyle=tint;
    ctx.setLineDash([5,4]);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  function marker(pos,tint,r,title,filled) {
    reserve(pos,r);
    ctx.beginPath();
    ctx.arc(...pos,r,0,Math.PI*2);
    ctx.lineWidth=1.7;
    ctx.strokeStyle=tint;
    ctx.fillStyle=filled?'#09151e':'#ffb25135';
    ctx.fill();
    ctx.stroke();
    if (title) caption?.(pos,title,tint);
  }
  const visibleRescuePatch=rescueIds.filter(id=>showRoute(id-1)).length<rescueIds.length;
  if (model.sectors) for (const p of planes) {
    const i=p.id-1;
    if(!showRoute(i))continue;
    const tint=colors[i],active=p.id===selected;
    if(fixedLane(model,i) && !p.navigation) {
      if(p.mode==='AUTO' && p.survey?.contact) {
        const cue=project(...p.survey.contact);
        segment(project(p.x,p.z,p.y),cue,tint);
        marker(cue,'#ffba63',6,active && '上报线索',false);
      }
      continue;
    }
    // Only the selected search team highlights its assigned patch inside the
    // shared perimeter. It is not a flight path or a known target position.
    for (const {x,z,r,rx,rz} of rescueLane(model,i)&&!active&&!visibleRescuePatch?[]:model.sectors[i] || []) {
      ctx.beginPath();
      if(rx && rz) {
        for(const [a,b] of [[-1,-1],[1,-1],[1,1],[-1,1]])ctx.lineTo(...project(x+a*rx,z+b*rz))
      } else for(let k=0;k<48;k++) {
        const a=k*Math.PI/24;
        ctx.lineTo(...project(x+r*Math.cos(a),z+r*Math.sin(a)));
      }
      ctx.closePath();
      ctx.fillStyle=tint+'13';
      ctx.fill();
      ctx.lineWidth=1.15;
      ctx.strokeStyle=tint+'a0';
      ctx.setLineDash([3,4]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (!['AUTO','RETURN','DIVERT'].includes(p.mode)) continue;
    const target=routeTarget(p,model.routes[i]);
    if (target) {
      const dest=project(...target,p.ground || p.mode!=='AUTO' ? undefined : p.y);
      let from=project(p.x,p.z,p.y);
      for (const point of p.via||[]) {
        const waypoint=project(...point);
        segment(from,waypoint,tint);
        from=waypoint;
      }
      segment(from,dest,tint);
      marker(dest,tint,active?5:3,active && targetLabel(p),true);
    }
    const nav=p.mode==='AUTO' && p.navigation;
    const contact=nav?.contact || nav?.estimate;
    if (contact) marker(project(...contact),'#ffba63',7,active &&
      ({track:'估计位置',predict:'预测位置',reacquire:'失联前估计'}[nav.phase]),false);
  }
  if (helicopter) {
    const {x,z,y,yaw,phase,target}=helicopter;
    const pos=project(x,z,y),angle=yaw*Math.PI/180;
    const head=project(x+Math.sin(angle)*10,z-Math.cos(angle)*10,y);
    const tint='#ff995b';
    if (phase!=='standby' && target) {
      const dest=project(...target);
      segment(pos,dest,tint);
      marker(dest,tint,7,null,false);
    }
    reserve(pos,14);
    caption?.(pos,'消防直升机',tint);
    ctx.translate(...pos);
    ctx.rotate(Math.atan2(head[1]-pos[1],head[0]-pos[0])+Math.PI/2);
    if (!caption) ctx.scale(.62,.62);
    ctx.fillStyle=tint;
    ctx.strokeStyle='#10141a';
    ctx.lineWidth=1.5;
    ctx.beginPath();
    ctx.roundRect(-5,-10,10,15,5);
    ctx.rect(-1.5,5,3,8);
    ctx.rect(-5,13,10,2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-12,-5);ctx.lineTo(12,1);
    ctx.moveTo(3,-14);ctx.lineTo(-3,10);
    ctx.lineWidth=3;
    ctx.stroke();
    ctx.strokeStyle='#fff';
    ctx.lineWidth=1.6;
    ctx.stroke();
  }
  ctx.restore();
}
