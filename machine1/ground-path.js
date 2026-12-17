import {halfExtent,height,waterDistance,riverX,villages,towers,gridYard} from '../assets/terrain.js'
import {stations} from '../assets/stations.js'
import {roverStations} from '../assets/fleet.js'

// Index only the 300 m forest tiles visited by a rover. Use the exact rendered
// trunks, without running a second random placement pass.
const tiles=new Map(), trees=new Map()
const key=(x,z)=>x*4096+z
export function mapTrees(cells) {
  tiles.clear()
  trees.clear()
  for(const {mesh:{geometry:g}} of cells) {
    const c=g.boundingSphere.center
    tiles.set(key(Math.floor(c.x/300),Math.floor(c.z/300)),g.attributes.tree.array)
  }
}
function nearTrunk(x,z,margin) {
  for(let i=Math.floor((x-margin)/10);i<=Math.floor((x+margin)/10);i++)
    for(let j=Math.floor((z-margin)/10);j<=Math.floor((z+margin)/10);j++) {
      const tile=key(Math.floor(i/30),Math.floor(j/30)),points=tiles.get(tile)
      if(points) {
        tiles.delete(tile)
        for(let n=0;n<points.length;n+=4) {
          const u=points[n],v=points[n+2],k=key(Math.floor(u/10),Math.floor(v/10))
          if(!trees.has(k))trees.set(k,[])
          trees.get(k).push(u,v)
        }
      }
      const trunks=trees.get(key(i,j))
      if(trunks)for(let n=0;n<trunks.length;n+=2)
        if((x-trunks[n])**2+(z-trunks[n+1])**2<margin*margin)return true
    }
  return false
}

// Cache the grades of the two actual triangles in each terrain cell.
const slopes=new Map()
export function gradeAt(x,z) {
  const a=Math.floor(x/10)*10,b=Math.floor(z/10)*10,k=key(a/10,b/10)
  let slope=slopes.get(k)
  if(!slope) {
    const p=height(a+10,b),q=height(a,b+10)
    slope=[height(a,b),height(a+10,b+10)].map(y=>Math.hypot(p-y,q-y)*.1)
    slopes.set(k,slope)
  }
  return slope[x-a+z-b<=10?0:1]
}
const excluded=[
  [...gridYard,34],
  ...villages.map(v=>[v.x,v.z,v.r+2]),
  ...stations.map(p=>[p.x,p.z,32]),
  ...towers.map(([x,z])=>[x,z,9])
]
export function driveable(x,z,margin=2.25) {
  if(Math.max(Math.abs(x),Math.abs(z))>=halfExtent-2 || gradeAt(x,z)>.48 ||
     waterDistance(x,z)<(margin>2?4:3) || nearTrunk(x,z,margin))return false
  if(margin>2 && (gradeAt(x-1,z-1)>.48 || gradeAt(x+1,z-1)>.48 ||
    gradeAt(x-1,z+1)>.48 || gradeAt(x+1,z+1)>.48))return false
  for(const [u,v,r] of excluded)if(Math.abs(x-u)<r+1 && (x-u)**2+(z-v)**2<(r+(margin>2?1:0))**2)return false
  for(const p of roverStations)
    if(Math.abs(x-p.x+3.4)<(margin>2?1.95:1.26) && Math.abs(z-p.z-1.85)<(margin>2?2.7:1.93))return false
  return true
}
export function clear(a,b,margin=2.25) {
  const dx=b[0]-a[0],dz=b[1]-a[1],n=Math.max(1,Math.ceil(Math.hypot(dx,dz)/1.5))
  for(let i=1;i<=n;i++)if(!driveable(a[0]+dx*i/n,a[1]+dz*i/n,margin))return false
  return true
}
export const gap=(a,b)=>Math.hypot(b[0]-a[0],b[1]-a[1])
const moves=[[1,0],[0,1],[-1,0],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]]
// Eight-neighbour A* with whole-edge collision tests. Bound the work of an
// unreachable goal and shorten the path only across tested lines of sight.
export function groundPath(start,goal) {
  if(!driveable(...goal) || (start[0]-riverX(start[1]))*(goal[0]-riverX(goal[1]))<0)return null
  if(clear(start,goal))return [goal]
  const open=[{p:start,g:0,f:0}],cost=new Map(),step=gap(start,goal)<25?2.5:6
  const cell=([x,z])=>key(Math.round((x-start[0])/step),Math.round((z-start[1])/step))
  cost.set(cell(start),0)
  for(let k=0;open.length && k<850;k++) {
    let pick=0
    for(let i=1;i<open.length;i++)if(open[i].f<open[pick].f)pick=i
    const node=open[pick],a=node.p
    open[pick]=open[open.length-1]
    open.pop()
    if(cost.get(cell(a))<node.g)continue
    const left=gap(a,goal)
    if(left<=16 && clear(a,goal)) {
      const route=[goal]
      for(let p=node;p.prev;p=p.prev)if(!clear(p.prev.p,route[0]))route.unshift(p.p)
      return route
    }
    for(const [dx,dz] of moves) {
      const b=[a[0]+dx*step,a[1]+dz*step],id=cell(b)
      const g=node.g+gap(a,b)*(1+.9*gradeAt(...b)**2)
      if(g>=(cost.get(id)??Infinity) || !driveable(...b) ||
        !clear(a,b,node.prev?2.25:1.65))continue
      cost.set(id,g)
      open.push({p:b,prev:node,g,f:g+1.12*gap(b,goal)})
    }
  }
  return null
}
