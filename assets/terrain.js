/* World coordinates are metres, X towards east, Z towards south, Y up. */
export const base = [168, 516]
export const patrolHeight = id => 74+id*6
export const routeTarget = (state,route) => state.homeLeg ? state.home : route[state.waypoint]
export const targetLabel = state => state.homeLeg ? '起降平台' : '航点 '+String(state.waypoint+1).padStart(2,'0')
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
  - 16 * Math.exp(-(((z - 516) / 66) ** 2))
export const villages = [
  {name:'云杉村',x:34,z:154,level:18,r:68},
  {name:'石河村',x:297,z:-1120,level:19,r:79},
  {name:'松林村',x:149,z:1670,level:17,r:73},
  {name:'北山村',x:93,z:-2350,level:17,r:65}
]
export const towerX = z => 478 + 132*Math.sin(z/462) + 54*Math.cos(z/209)
export const towers = Array.from({length:33},(_,i) => {
  const z=2720-i*170
  return [towerX(z),z]
})
export const slidePath = [[962,635],[802,491],[681,442],[512,386],[415,326],[332,315],[226,270],[151,258],[98,242],[43,223]]
export const missionNames = {forest:'森林巡检', power:'电网巡检', slide:'泥石流灾后巡检'}

const ridge = (x, z, radius) => Math.exp(-(x * x + z * z) / (radius * radius))
export function height(x, z) {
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
  const t = Math.max(0, Math.min(1, (apron - 42) / 44))
  let level = 20 + (terrain - 20) * t * t * (3 - 2 * t)
  for (const village of villages) {
    const dx=x-village.x,dz=z-village.z
    if (Math.abs(dx)>village.r+34 || Math.abs(dz)>village.r+34) continue
    const edge=Math.min(1,Math.max(0,(Math.hypot(dx,dz)-village.r)/34))
    level = village.level + (level-village.level)*edge*edge*(3-2*edge)
  }
  return level
}

const sample = fn => Array.from({length: 301}, (_, i) => {
  const z = i * 20 - halfExtent
  return [+fn(z).toFixed(2), z]
})

export const world = {
  type: 'WORLD', base, halfExtent, mission:'forest', river: sample(riverX), road: sample(roadX),
  routes: [
    [[-620, -60], [-1650, -250], [-2380, -1120], [-1960, -2360], [-875, -2020], [-325, -980]],
    [[534,196], [760, -1270], [1690, -2360], [2430, -1690], [1940, -620], [865, 120]],
    [[720, 182], [2280, 1140], [1520, 2250], [-560, 2470], [-1860, 1450], [-724, 872]]
  ]
}
export const routes = {
  forest:world.routes,
  power:[
    [[towerX(510)-45,510], ...towers.slice(0,14).reverse().map(([x,z])=>[x-55,z]),[196,2180],[301,1180]],
    [[towerX(340),340], ...towers.slice(14,24).map(([x,z])=>[x+42,z]),[251,-850],[360,152]],
    [[towerX(-170)+80,-170], ...towers.slice(18).map(([x,z])=>[x-46,z]),[1035,-1920],[755,-540]]
  ],
  slide:[
    [[68,219],[15,74],[roadX(-460),-460],[290,-1120],[81,-60]],
    [[115,240],[306,297],[534,411],[817,490],[962,642],[652,621],[379,424]],
    [[483,375],[261,276],[30,192],[riverX(210),210],[riverX(720),720],[153,1670],[245,855]]
  ]
}
