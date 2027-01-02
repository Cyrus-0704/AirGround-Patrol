// Render labelled pairs on a private loopback server. No pilot or model connections.
const {chromium}=require('playwright-core')
const fs=require('node:fs'),http=require('node:http'),path=require('node:path')
const root=path.resolve(__dirname,'../..'),folder=path.join(root,'.work/screen31/samples')
const classes=['wild_boar','cow','sheep','deer','tiger','bear','person','forest','power','slide','empty']
const renderModule=`
import * as T from '/assets/three.module.js'
import {buildScene} from '/flight/forest.js'
import {forestSite,towers,slideSite,height,surfaceHeight} from '/assets/terrain.js'
import {weatherState} from '/assets/weather.js'
let seed=18035+Math.floor(Number(location.search.slice(1))/40)*2309
Math.random=()=>((seed=Math.imul(1664525,seed)+1013904223)>>>0)/4294967296
const render=new T.WebGLRenderer({preserveDrawingBuffer:true})
render.setSize(640,360)
const cam=new T.PerspectiveCamera(54.5,16/9,.15,5500);cam.userData.stream=true
const {scene,birds,particles,buildings,wildlife,update,visibleFrom,ready}=buildScene()
await ready
await new Promise(r=>setTimeout(r,700))
const names={cow:'Cow',wild_boar:'Boar',deer:'Stag',sheep:'Sheep',tiger:'Tiger',bear:'Bear',person:'Person'}
let time=0
window.renderPair=(category,i)=>{
  const biological=!!names[category],grid=category==='power',forest=category==='forest'
  const mission=biological?(category==='person'?'rescue':'wildlife'):category
  const same=wildlife.root.children.filter(o=>o.name===names[category])
  const subject=biological?same[i%same.length]:null
  const weather=weatherState(['clear','cloudy','gust','clear','rain','clear','rain','fog','rain'][i%9])
  buildings.clear()
  particles.clear()
  const a=2.399963*i+.13+Math.random()*.6,low=(biological||category==='empty')&&i%4<2
  const label=biological?category:forest?['fire','smoke','both','both'][i%4]:grid?'tilted':category==='slide'?'landslide':null
  if(forest)particles.ignite(forestSite[0]+Math.random()*150-75,forestSite[1]+Math.random()*150-75)
  if(forest)for(let j=0;j<32;j++)particles.animate(time+j*.1,weather,{...weather,offsetX:0,offsetZ:0},.1)
  time+=.34
  update([],time,weather)
  const [x,z]=biological?[subject.position.x,subject.position.z]:grid?towers[13]:forest?[particles.incident.x,particles.incident.z]:
    category==='slide'?slideSite:[Math.random()*5100-2550,Math.random()*5100-2550]
  const y=surfaceHeight(x,z)
  const distance=low?6+Math.random()*18:biological?35+Math.random()*119:grid?46+Math.random()*78:55+Math.random()*138
  const h=low?1.18:biological?78+Math.random()*51:grid?41+Math.random()*64:50+Math.random()*75
  cam.fov=low?25+Math.random()*20:biological?6+Math.random()*10:37+Math.random()*22
  cam.updateProjectionMatrix()
  const u=x+Math.cos(a)*distance,v=z+Math.sin(a)*distance
  cam.position.set(u,low?surfaceHeight(u,v)+h:Math.max(surfaceHeight(u,v)+40,y+h),v)
  const near=biological?(low?.75:1.85):10
  cam.lookAt(x+(Math.random()-.5)*2*near,y+(grid?20:forest?16:biological?.85:6),z+(Math.random()-.5)*near*2)
  visibleFrom(cam)
  for(const bird of birds)bird.root.visible=false
  return (label?['normal',label]:['normal']).map(event=>{
    const on=event!=='normal'
    particles.smoke.visible=event==='smoke'||event==='both'
    particles.fire.visible=event==='fire'||event==='both'
    particles.mist.visible=forest&&i%7===0
    if(buildings.tilted!==(event==='tilted'))buildings.toggleTower()
    buildings.debris.visible=event==='landslide'
    if(!biological){update([],time,weather);visibleFrom(cam);for(const bird of birds)bird.root.visible=false}
    for(const obj of wildlife.root.children)obj.visible=on&&obj===subject
    render.render(scene,cam)
    const jpg=render.domElement.toDataURL('image/jpeg',.81).split(',')[1]
    return {name:mission+'-'+event+'-'+String(i).padStart(3,'0')+'-'+category,jpg}
  })
}
window.renderReady=true
`
const server=http.createServer((req,res)=>{
  const p=req.url.split('?')[0]
  if(p==='/')return res.setHeader('Content-Type','text/html').end('<script type="module" src="/flight/sample.js"></script>')
  const file=path.resolve(root,'.'+p)
  if(!/^\/(assets|flight)\//.test(p)||!file.startsWith(root+path.sep)||p.includes('..'))return res.writeHead(404).end()
  res.setHeader('Content-Type',({js:'text/javascript',png:'image/png',jpg:'image/jpeg',glb:'model/gltf-binary'})[p.split('.').pop()]||'application/octet-stream')
  if(p==='/flight/sample.js')return res.end(renderModule)
  if(!fs.existsSync(file))return res.writeHead(404).end()
  fs.createReadStream(file).pipe(res)
})
async function main(){
  console.log('Output',folder)
  fs.mkdirSync(folder,{recursive:true})
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader','--ignore-gpu-blocklist']})
  try {
    for(let first=0;first<320;first+=40) {
      const page=await browser.newPage()
      const errors=[]
      page.on('pageerror',err=>errors.push(err.message))
      page.on('response',r=>{if(!r.ok()&&!r.url().endsWith('favicon.ico'))errors.push(r.url())})
      await page.goto('http://127.0.0.1:'+server.address().port+'/?'+first)
      await page.waitForFunction(()=>window.renderReady,null,{timeout:45000})
      for(const m of classes)for(let i=first;i<first+40;i+=4){
        const photos=await page.evaluate(([m,i])=>Array.from({length:4},(_,k)=>renderPair(m,i+k)).flat(),[m,i])
        if(errors.length)throw Error(errors.join('\n'))
        for(const {name,jpg} of photos)fs.writeFileSync(path.join(folder,name+'.jpg'),Buffer.from(jpg,'base64'))
      }
      console.log('Rendered',first,'through',first+39)
      await page.close()
    }
  } finally {await browser.close()}
}
main().catch(err=>{console.error(err);process.exitCode=1}).finally(()=>server.close())
