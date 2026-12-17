// The first ten aircraft retain their radio ids. New pairs cover the remaining
// original circuits. Ground vehicles use the last five transport channels.
export const rescueIds=[9,10,23,24,25,26]
export const missions=[
  'forest','forest','power','power','slide','slide','wildlife','wildlife','rescue','rescue',
  'forest','forest','forest','forest','power','power','power','power','slide','slide','slide','slide',
  'rescue','rescue','rescue','rescue',
  'wildlife','wildlife','wildlife','rescue','rescue'
]
export const UAV_COUNT=26
export const ids=missions.map((_,i)=>i+1)
export const isGround=id=>id>UAV_COUNT
export const vehicleName=id=>(isGround(id)?'UGV-':'UAV-')+String(isGround(id)?id-UAV_COUNT:id).padStart(2,'0')
export const colors=['#54efc6','#ffbd69','#89c3ff','#d59cff','#ff8c80','#e5e781','#75e2ff','#f7a6db',
  '#b7e776','#ff9364','#46d8d1','#dbbc7b','#80bff2','#eb9eac','#9ab5ff','#94e9ce','#f2c762',
  '#c7aaf3','#fc937a','#eea6e1','#6ae1b4','#f9d88e','#78bafb','#f3a4bd','#9ed789','#bbabff',
  '#77d9b2','#f4c675','#88c1ed','#e7a2c0','#b0d782']

export const roverStations=[
  {name:'杉岭车站',x:-894,z:-1174},{name:'东坡车站',x:1596,z:2216},
  {name:'林谷车站',x:-1074,z:-274},{name:'石滩车站',x:1876,z:-744},{name:'松溪车站',x:-1644,z:126}
]
