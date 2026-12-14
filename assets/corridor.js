// Horizontal coordinates in metres. AGL is relative to ground or water, not the valley datum.
export const corridor = Object.freeze({halfWidth:90, floor:45, ceiling:125, pad:9, approach:42})

export function lowerBound(x,z,home,limits=corridor) {
  const d=Math.hypot(x-home[0],z-home[1])
  const t=Math.max(0,Math.min(1,(d-limits.pad)/(limits.approach-limits.pad)))
  return 1.1+(limits.floor-1.1)*t*t*(3-2*t)
}

// The union of the capped legs includes all bends, the closing leg, and the base access.
// The optional ingress exists only when switching mission away from the new route.
export function legs(route,home,transfer=null) {
  const list=route.map((a,i)=>({a,b:route[(i+1)%route.length],index:i}))
  list.unshift({a:home,b:route[0],index:-1})
  if(transfer) list.push({a:transfer,b:route[0],index:-2})
  return list
}

export function nearest(path,x,z) {
  let result=null, best=Infinity
  for (const {a,b,index} of path) {
    const dx=b[0]-a[0],dz=b[1]-a[1]
    const t=Math.max(0,Math.min(1,((x-a[0])*dx+(z-a[1])*dz)/(dx*dx+dz*dz||1)))
    const px=a[0]+t*dx,pz=a[1]+t*dz
    const d=(x-px)**2+(z-pz)**2
    if(d<best) {
      result={x:px,z:pz,index,t}
      best=d
    }
  }
  const distance=Math.sqrt(best)
  result.distance=distance
  result.nx=distance<1e-6?0:(x-result.x)/distance
  result.nz=distance<1e-6?0:(z-result.z)/distance
  return result
}

// Both options follow the loop back to its junction with the base. Never cut across a bend.
export function homeward(route,leg,x,z) {
  if (leg===-1) return []
  if (leg===-2) return [0]
  function option(start,delta) {
    const ids=[]
    let cost=0,previous=[x,z]
    for(let i=start;;i=(i+delta+route.length)%route.length) {
      const point=route[i]
      cost+=Math.hypot(point[0]-previous[0],point[1]-previous[1])
      ids.push(i)
      if(!i) return {ids,cost}
      previous=point
    }
  }
  const backward=option(leg,-1), forward=option((leg+1)%route.length,1)
  return (backward.cost<forward.cost ? backward : forward).ids
}
