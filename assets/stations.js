export const stations = [
  {name:'森林基地', x:168, z:516},
  {name:'南电站', x:580, z:2330},
  {name:'北电站', x:620, z:-1720},
  {name:'西侧站', x:-720, z:1190},
  {name:'西南站', x:-1580, z:1790},
  {name:'西北站', x:-1750, z:-1480},
  {name:'东南站', x:1650, z:1170},
  {name:'东北站', x:1780, z:-1590},
  {name:'西站', x:-2220, z:160}
]

// Local X/Z metres relative to the main apron. The truck yard is outside
// the northern fence. The clear middle opening leads to the service lane.
export const depot={
  parking:[-3,-20.5,10,8],
  pickups:[[-4.9,-20.5],[-1.1,-20.5]],
  lodges:[[32.5,8],[21,-25],[-14.5,-32]],
  lights:[[-25.8,-13.4],[25.8,-13.4]],
  windsock:[-27,-5.5],
  helipad:[12,27]
}

// One home address per aircraft. The roster, geometry and dispatch choices
// all come from this assignment, including the two shared visitor berths.
const baseIndex=[0,0,0,1,3,3,5,8,7,8,8,2,6,3,0,2,0,2,4,4,3,3,5,2,0,6]
const homes=[]
for(const [i,site] of stations.entries()) {
  const residents=baseIndex.flatMap((home,j)=>home===i?[j+1]:[])
  const columns=Math.ceil(residents.length/2),pitch=i===0?9.6:8
  const halfRow=i===0?5.5:4.5
  site.size=i===0?[47,26]:[columns*pitch+14,18]
  site.pads=residents.map((id,k)=>{
    const count=k<columns?columns:residents.length-columns
    const x=site.x+(k%columns-count/2)*pitch
    const z=site.z+(residents.length===1?0:k<columns?-halfRow:halfRow)
    homes[id]=[x,z]
    return {id,code:'H'+String(id).padStart(2,'0'),point:homes[id]}
  })
  for(const side of [-1,1])site.pads.push({
    id:0,code:side<0?'V1':'V2',point:[site.x+columns*pitch/2,site.z+side*halfRow]
  })
}

export function homeFor(id) { return homes[id].slice() }

export function nearestStation(x,z) {
  const distance=site=>(site.x-x)**2+(site.z-z)**2
  return stations.reduce((best,site)=>distance(site)<distance(best)?site:best)
}

export function onStation(s,site) {
  return Math.abs(s.x-site.x)<=site.size[0]/2 && Math.abs(s.z-site.z)<=site.size[1]/2
}

// A diversion reserves the slot immediately. Grounded and departing craft
// still block it until they physically clear the rotor envelope.
export function occupied([x,z],planes,except=0) {
  return planes.some(p=>p.id!==except && !p.ground && (
    p.pad && (p.pad[0]-x)**2+(p.pad[1]-z)**2<1 ||
    p.altitude<8 && (p.x-x)**2+(p.z-z)**2<6.2**2))
}

export function servicePad(s,planes=[]) {
  let best=null,range=Infinity
  for(const site of stations) {
    const d=(s.x-site.x)**2+(s.z-site.z)**2
    if(d>=range)continue
    let slot=null,closest=Infinity
    for(const candidate of site.pads) {
      if(candidate.id && candidate.id!==s.id)continue
      const [x,z]=candidate.point
      const distance=(s.x-x)**2+(s.z-z)**2
      if(distance>=closest || occupied(candidate.point,planes,s.id))continue
      slot=candidate
      closest=distance
      if(candidate.id)break
    }
    if(slot) {
      best={station:site,pad:slot.point,padCode:slot.code,distance:Math.sqrt(closest)}
      range=d
    }
  }
  return best
}

export function stationLabel(site,planes,selected,detail) {
  if(!site.pads)return site.name
  const visitors=site.pads.filter(p=>!p.id)
  const free=visitors.filter(p=>!occupied(p.point,planes)).length
  if(!detail && !site.pads.some(p=>p.id===selected) && free===visitors.length)return site.name
  return site.name+' · 驻 '+(site.pads.length-visitors.length)+' · 客位余 '+free+'/'+visitors.length
}

export function serviceLabel(s) {
  return s?.padCode ? s.station+' · '+s.padCode : s?.station
}
