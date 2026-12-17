import {ids, missions, rescueIds, UAV_COUNT, isGround, roverStations} from './fleet.js'
import {stations,homeFor,serviceLabel} from './stations.js'
/* World coordinates are metres, X towards east, Z towards south, Y up. */
export const base = [168, 516]
export const apronSize = stations[0].size
export const onApron = (x,z) => Math.abs(x-base[0])<=apronSize[0]/2 && Math.abs(z-base[1])<=apronSize[1]/2
// AGL setpoints leave room for gusts on both sides of the 45–125 m band.
const cruise=[78,94,67,83,72,88,62,98,100,108,58,79,64,90,56,76,71,86,60,80,74,92,96,104,112,118]
export const patrolHeight = id => isGround(id) ? 0 : cruise[id-1]
export const routeTarget = (state,route) => state.pad ?? state.reentry ?? (state.homeLeg ? state.home : state.navigation?.target ?? route[state.waypoint])
export const targetLabel = state => state.reentry ? '续巡点' : serviceLabel(state) || (state.homeLeg ? (state.ground?'车站':'起降平台') :
  state.navigation?.label || (state.ground?'巡查点 ':'航点 ')+String(state.waypoint+1).padStart(2,'0'))
export const halfExtent = 3000
export const forestSite = [378,334]
// X/Z metres are shared by the 3D terrain, flight physics and the command map.
export const waterLevel = .48
const reservoir = z => Math.exp(-(((z - 454) / 151) ** 2))
export const riverX = z => -288 + 142 * Math.sin(z / 213) + 58 * Math.sin(z / 91) - 82 * Math.cos(z / 556)
  + 116 * reservoir(z) + 4 * Math.sin(z / 28) + 2.6 * Math.cos(z / 17)
export const riverWidth = z => 31 + 6 * Math.cos(z / 59) + 13 * (1 + Math.sin(z / 297)) ** 3
  + reservoir(z) * (77 + 11 * Math.sin(z / 33)) + 3 * Math.cos(z / 14)

// The eastern lake has its own basin and an irregular radial shoreline.
const basin = {name:'碧溪湖', x:899, z:35, rx:218, rz:166}
const bankRadius = a => 1 + .118*Math.cos(3*a+.55) + .088*Math.sin(5*a) + .037*Math.cos(9*a)
basin.shore = Array.from({length:144}, (_, k) => {
  const a=2*Math.PI*k/144, r=bankRadius(a)
  return [basin.x+basin.rx*r*Math.cos(a), basin.z+basin.rz*r*Math.sin(a)]
})
export const lakes = [basin]
export function waterDistance(x,z) {
  const d = Math.abs(x-riverX(z))-riverWidth(z)
  const dx=(x-basin.x)/basin.rx, dz=(z-basin.z)/basin.rz
  // The lake still influences the height gradient outside its shoreline. An
  // abrupt bounding-box cutoff here created an 11.7 m step on the southern slope.
  return Math.min(d, basin.rz*(Math.hypot(dx,dz)-bankRadius(Math.atan2(dz,dx))))
}
export const roadX = z => 145 + 68 * Math.sin((z - 516) / 152) + 25 * Math.sin((z - 516) / 58)
  - 24 * Math.exp(-(((z - 516) / 66) ** 2))
export const villages = [
  {name:'云杉村',x:34,z:154,level:18,r:68},
  {name:'石河村',x:297,z:-1120,level:19,r:79},
  {name:'松林村',x:-1110,z:1460,level:131,r:67},
  {name:'北山村',x:93,z:-2350,level:17,r:65}
]
export const towerX = z => 478 + 132*Math.sin(z/462) + 54*Math.cos(z/209)
export const towers = Array.from({length:33},(_,i) => {
  const z=2720-i*170
  return [towerX(z),z]
})
// The substation occupies a level work yard rather than the ungraded hill.
export const gridYard=[towers[14][0]+44,towers[14][1]-16]
// Songlin lies on the west slope. A contour road crosses the fan north of the settlement.
const smooth=(a,b,x)=>{const u=Math.max(0,Math.min(1,(x-a)/(b-a)));return u*u*(3-2*u)}
export function laneX(z) {
  const d=z-1460
  return -1110+smooth(38,100,Math.abs(d))*(22*Math.sin(d/43)+14*Math.sin(d/29))+
    Math.max(0,Math.abs(d)-135)*.72
}
export const songlinRoad=Array.from({length:161},(_,i)=>[laneX(1010+5*i),1010+5*i])
export const slideSite=[laneX(1345),1345]
export const slideArea=[-1700,1000,960,820]
export function slideZ(x) {
  const t=(x+1600)/600
  return 1353-179*(1-t)**2+17*Math.sin(12*t)+8*Math.sin(27*t)
}
// Positive on exposed ground. A scarp feeds a confined reach and several runout lobes.
export function debrisDepth(x,z) {
  if(x< -1610 || x> -925 || z<1100 || z>1445) return -100
  const t=(x+1600)/600, side=z-slideZ(x)
  const edge=3*Math.sin(.19*x+.074*z)+2.2*Math.sin(.33*z-.04*x)+1.6*Math.cos(.45*x+.36*z)
  const width=14+5*Math.sin(18*t)+4*Math.cos(35*t)+19*smooth(.52,.84,t)
  const channel=Math.min(width-Math.abs(side),x+1595,-1065-x)
  const lobe=(cx,cz,a,b,k)=>b*(1-Math.hypot((x-cx)/a,(z-cz-k*(x-cx))/b))
  return Math.max(channel,lobe(-1552,1207,47,35,.47),
    lobe(-1115,1330,96,51,.03),lobe(-1054,1364,89,32,.42),
    lobe(-1060,1311,98,24,-.35),lobe(-1037,1335,88,25,.01))+edge
}
export const missionNames = {forest:'森林巡检', power:'电网巡检', slide:'泥石流灾后巡检',wildlife:'动物巡检',rescue:'人员搜救',mixed:'分区联巡'}

const ridge = (x, z, radius) => Math.exp(-(x * x + z * z) / (radius * radius))
function naturalHeight(x, z) {
  const bank = waterDistance(x,z)
  const apron = Math.hypot(x - base[0], z - base[1])
  const hills = 212 * ridge(x + 725, z + 614, 360)
    + 245 * ridge(x - 716, z + 434, 300)
    + 135 * ridge(x - 930, z - 684, 325)
    + 148 * ridge(x + 735, z - 306, 365)
    + 574 * ridge(x + 1930,z + 1780,785)
    + 385 * ridge(x + 2140,z - 1500,930)
    + 582 * ridge(x - 2028,z + 2185,770)
    + 405 * ridge(x - 2102,z - 1618,832)
  const warp = 1.7 * Math.sin(z / 169) + 1.1 * Math.cos(x / 92)
  const roughness = 0.077 * Math.sin(x / 73 + warp) * Math.cos(z/106 - warp*.53)
    + 0.041 * Math.cos(x / 39 + z / 43 + warp) * Math.sin(z / 45)
  const rolling = 19 + 6 * Math.sin(x / 94) * Math.cos(z / 112)
    + 3 * Math.cos(x / 35 + z / 47) + 1.2 * Math.sin((x - 2 * z) / 23)
  const rim = Math.max(0,Math.min(1,(Math.max(Math.abs(x),Math.abs(z))-2480)/1450))
  const distant = rim * (460 + 218*Math.sin(x/393+warp*.48)*Math.cos(z/282)
    + 56*Math.sin(x/90)*Math.cos(z/78+warp))
  const profile = Math.min(1, Math.max(0, -bank/56))
  const shoreline = Math.min(1,Math.max(0,1-Math.abs(bank)/18))
  const bars = 1.6 * Math.sin(z*.078+x*.04) * Math.cos(x*.104-z*.025)
  const bed = -profile * (8.15+3.6*profile) + bars*profile*.68
  const upland = rolling + hills * (1 + roughness) + distant
  // Keep a narrow gradient at the waterline: a continuous shallow shelf joins wet sand to grass.
  const rise = Math.max(0,bank)
  const terrain = waterLevel + bed + upland * (1-Math.exp(-rise/(75+upland*.65))) *
    (.51+.49*Math.min(1,rise/43)) + shoreline*bars*.22
  const t = Math.max(0, Math.min(1, (apron - 49) / 37))
  let level = 20 + (terrain - 20) * t * t * (3 - 2 * t)
  // Incise the drainage into the same ground sampled by the renderer and flight physics.
  if (x> -1660 && x< -940 && z>1000 && z<1500) {
    const u=Math.max(0,Math.min(1,(x+1600)/600)),dy=Math.abs(z-slideZ(x))
    const blend=smooth(-1660,-1600,x)*(1-smooth(-1000,-940,x))*(1-smooth(12,78,dy))
    const bed=104+147*(1-u)**1.3+Math.min(16,.009*dy*dy)*(1-.75*smooth(.5,1,u))
    level+=(bed-level)*blend
  }
  for (const village of villages) {
    const dx=x-village.x,dz=z-village.z
    if (Math.abs(dx)>village.r+34 || Math.abs(dz)>village.r+34) continue
    const edge=Math.min(1,Math.max(0,(Math.hypot(dx,dz)-village.r)/34))
    level = village.level + (level-village.level)*edge*edge*(3-2*edge)
  }
  return level
}

// Physics, maps and rendered terrain share the same apron and access grades.
const pads = new Map()
for (const {x,z,r=42} of [...stations.slice(1),...roverStations.map(({x,z})=>({x,z,r:32}))]) {
  const pad={x,z,y:naturalHeight(x,z),r}
  for(let i=Math.floor((x-r-42)/256);i<=Math.floor((x+r+42)/256);i++)
    for(let j=Math.floor((z-r-42)/256);j<=Math.floor((z+r+42)/256);j++) pads.set(128*i+j,pad)
}
const yardLevel=naturalHeight(...gridYard)
export function height(x,z) {
  const yard=Math.max(Math.abs(x-gridYard[0])-34,Math.abs(z-gridYard[1])-26)
  if(yard<16)return yardLevel+(naturalHeight(x,z)-yardLevel)*smooth(0,16,yard)
  const pad=pads.get(128*Math.floor(x/256)+Math.floor(z/256))
  if (!pad) return naturalHeight(x,z)
  const d=Math.hypot(x-pad.x,z-pad.z)
  if(d<=pad.r) return pad.y
  return pad.y+(naturalHeight(x,z)-pad.y)*smooth(pad.r,pad.r+42,d)
}
export function clearing(x,z) {
  const pad=pads.get(128*Math.floor(x/256)+Math.floor(z/256))
  return pad && (x-pad.x)**2+(z-pad.z)**2 < (pad.r+1)**2
}

// Match the elevation of the two rendered triangles in a 10 m terrain cell.
// Feet and wheels otherwise float on the difference between mesh and noise.
export function surfaceHeight(x,z) {
  const a=Math.floor(x/10)*10,b=Math.floor(z/10)*10
  const u=(x-a)*.1,v=(z-b)*.1
  const p=height(a+10,b),q=height(a,b+10)
  if(u+v<=1)return height(a,b)*(1-u-v)+p*u+q*v
  return height(a+10,b+10)*(u+v-1)+p*(1-v)+q*(1-u)
}

const sample = fn => Array.from({length: 301}, (_, i) => {
  const z = i * 20 - halfExtent
  return [+fn(z).toFixed(2), z]
})

// The two passes share a corridor. Round the line end toward the return
// flank, preserving every tower inspection and the 90 m lateral envelope.
function powerCircuit(inspect,exit) {
  function turn([px,pz],[x,z],[ex,ez]) {
    const length=Math.hypot(x-px,z-pz),dx=(x-px)/length,dz=(z-pz)/length
    if((ex-x)*dx+(ez-z)*dz>-.5*Math.hypot(ex-x,ez-z))return []
    const side=Math.sign((ez-z)*dx-(ex-x)*dz)
    return Array.from({length:5},(_,i)=>{
      const angle=(i+1)*Math.PI/5,forward=42*Math.sin(angle),offset=42*side*(1-Math.cos(angle))
      return [x+dx*forward-dz*offset,z+dz*forward+dx*offset]
    })
  }
  return [...inspect,...turn(inspect.at(-2),inspect.at(-1),exit[0]),...exit,
          ...turn(inspect[1],inspect[0],exit.at(-1)).reverse()]
}
export const routes = {
  forest: [
    [[-620, -60], [-1650, -250], [-2380, -1120], [-1960, -2360], [-875, -2020], [-325, -980]],
    [[534,196], [760, -1270], [1690, -2360], [2430, -1690], [1940, -620], [865, 120]],
    [[720, 182], [2280, 1140], [1520, 2250], [-560, 2470], [-1860, 1450], [-724, 872]]
  ],
  power:[
    powerCircuit(towers.slice(0,14).reverse().map(([x,z])=>[x-55,z]),[[196,2180],[301,1180]]),
    powerCircuit(towers.slice(14,24).map(([x,z])=>[x+42,z]),[[251,-850],[360,152]]),
    powerCircuit([[towerX(-170)+80,-170],...towers.slice(18).map(([x,z])=>[x-46,z])],[[1035,-1920],[755,-540]])
  ],
  slide:[
    [[-825,1280],slideSite,[-1340,1285],[-1560,1200],[-1490,1040],[-970,1090]],
    [[-985,1580],[-1110,1460],[-1128,1260],[-1200,1190],[-1260,1380],[-1100,1620]],
    [[-1010,1200],[-1050,1395],[-950,1530],[-818,1710],[-530,1500],[riverX(995),995]]
  ]
}

// The river and lakeshore, two villages and their hillside approaches form
// the rescue exercise area. Six teams choose cells independently inside it.
export const rescueZone={name:'林谷徒步搜救区',west:-1920,east:2220,north:-1810,south:620,floor:45,ceiling:125}
export function insideRescue(x,z,margin=0) {
  const a=rescueZone
  return x>=a.west+margin && x<=a.east-margin && z>=a.north+margin && z<=a.south-margin
}
function rescueSector(id) {
  const index=[2,3,0,1,4,5][rescueIds.indexOf(id)]
  const {west,east,north,south}=rescueZone
  const rx=(east-west)/6,rz=(south-north)/4
  return {x:west+rx*(1+2*(index%3)),z:north+rz*(1+2*Math.floor(index/3)),rx,rz}
}

// The extra wildlife loop follows forest edges across both banks and does not
// depend on any spawn. Forest and slide circuits retain their original landmarks.
const wildlifeLoop=[
  [-1880,-1770],[-860,-2150],[1750,-1710],[2110,-730],[170,-570],[-1340,-900],
  [-1510,50],[990,340],[1820,970],[1590,1700],[-380,2100],[-1720,1610],[-2100,600],[-2380,-520]
]
const circuits=[
  routes.forest[1],routes.power[0],routes.slide[0],wildlifeLoop,null,
  routes.forest[0],routes.forest[2],routes.power[1],routes.power[2],routes.slide[1],routes.slide[2]
]
const sectors=ids.map(id=>{
  if(rescueIds.includes(id))return [rescueSector(id)]
  if(isGround(id)){
    const {x,z}=roverStations[id-UAV_COUNT-1]
    return [{x,z,r:1380}]
  }
  return []
})
export const world = {
  type:'WORLD',base,halfExtent,mission:'mixed',missions,stations,roverStations,sectors,rescueZone,
  river:sample(riverX),road:sample(roadX),songlinRoad,
  homes:ids.map(id=>isGround(id)?[roverStations[id-UAV_COUNT-1].x,roverStations[id-UAV_COUNT-1].z]:homeFor(id)),
  routes:ids.map(id=>{
    if(isGround(id)||rescueIds.includes(id))return [[sectors[id-1][0].x,sectors[id-1][0].z]]
    const circuit=circuits[Math.floor((id-1)/2)]
    if(id%2)return circuit
    const opposite=circuit.slice().reverse()
    if(missions[id-1]!=='power')return opposite
    // On a closed circuit the last vertex is next to the first. Start the
    // second inspection at the far tower, not at the near turnaround.
    const far={4:2720,16:-1190,18:-2720}[id]
    const entry=opposite.findIndex(p=>p[1]===far)
    return opposite.slice(entry).concat(opposite.slice(0,entry))
  })
}
