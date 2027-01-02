// A single listener at the selected vehicle. Browsers require a user gesture
// before audio can start. Never replay an old strike when the tab is restored.
let audio,noise,source
export function enableThunder(){
  const Audio=globalThis.AudioContext||globalThis.webkitAudioContext
  if(!Audio)return
  try{
    audio??=new Audio()
    if(audio.state==='suspended')audio.resume().catch(()=>{})
  }catch{/* Visual effects still work when audio is unavailable. */}
}
export function silenceThunder(){
  if(source){source.stop();source.disconnect();source=null}
}
export function thunderDelay(distance){return distance/343}
export function playThunder(distance){
  if(!audio||audio.state!=='running'||document.hidden)return
  silenceThunder()
  if(!noise){
    noise=audio.createBuffer(1,Math.ceil(audio.sampleRate*5),audio.sampleRate)
    const samples=noise.getChannelData(0)
    for(let i=0;i<samples.length;i++)samples[i]=Math.random()*2-1
  }
  const start=audio.currentTime+thunderDelay(distance)
  const level=.65/(1+distance/950)
  const src=source=audio.createBufferSource()
  src.buffer=noise
  src.playbackRate.value=.91+Math.random()*.15
  // A short crack and a low, rolling tail with two softer echoes.
  for(const [lag,hz,gain,decay] of [[0,1500,.22,.26],[.04,215,1,3.9],[.48,160,.62,3.6],[1.16,115,.48,3.4]]){
    const filter=audio.createBiquadFilter(),amp=audio.createGain()
    filter.type='lowpass'
    filter.frequency.value=hz
    filter.Q.value=.7
    const t=start+lag
    amp.gain.setValueAtTime(0,start)
    amp.gain.setValueAtTime(0,t)
    amp.gain.linearRampToValueAtTime(gain*level,t+(lag?.11:.012))
    amp.gain.exponentialRampToValueAtTime(.0001,t+decay)
    src.connect(filter).connect(amp).connect(audio.destination)
  }
  src.onended=()=>{if(source===src)source=null;src.disconnect()}
  src.start(start)
}

const rad=Math.PI/180
export function lightningClock(ground,sound=playThunder,random=Math.random){
  let next=null,strike=null
  return (now,weather,camera)=>{
    if(weather.preset!=='rain'){
      next=strike=null
      return null
    }
    next??=now+2400
    if(now>=next){
      const [x,z,y,,,yaw,fov]=camera
      const angle=(yaw+(random()-.5)*Math.min(fov*.45,34))*rad
      const distance=420+random()*650
      const east=x+Math.cos(angle)*distance,south=z+Math.sin(angle)*distance
      const base=ground(east,south)
      const path=[[east,south,base]],paths=[path]
      for(let i=1;i<=32;i++){
        const [a,b,c]=path.at(-1)
        path.push([a+(random()-.5)*28,b+(random()-.5)*28,c+13+random()*13])
        if(i%5===0){
          const fork=[path.at(-1)],dir=random()*2*Math.PI
          for(let j=0;j<7;j++){
            const [u,v,h]=fork.at(-1)
            fork.push([u+11*Math.cos(dir)+random()*12-6,v+11*Math.sin(dir)+random()*12-6,h-random()*11])
          }
          paths.push(fork)
        }
      }
      strike={paths,time:now}
      sound(Math.hypot(distance,y-base))
      next=now+8500+random()*10500
    }
    return strike&&now-strike.time<750?strike:null
  }
}

// Project the same world-space branches into the operator and vehicle views.
export function drawLightning(ctx,camera,strike,now){
  if(!strike)return
  const age=(now-strike.time)/750
  if(age<0||age>=1)return
  const [x,z,y,roll,pitch,yaw,fov]=camera
  const {width:w,height:h}=ctx.canvas,f=w/2/Math.tan(fov*rad/2)
  const cy=Math.cos(yaw*rad),sy=Math.sin(yaw*rad),cp=Math.cos(pitch*rad),sp=Math.sin(pitch*rad)
  const cr=Math.cos(roll*rad),sr=Math.sin(roll*rad)
  const reduced=globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  const power=(1-age)**2*(reduced?.22:1)
  ctx.save()
  ctx.fillStyle='#c2dfff'
  ctx.globalAlpha=.25*power
  ctx.fillRect(0,0,w,h)
  ctx.lineJoin='round'
  for(const [i,line] of strike.paths.entries()){
    ctx.beginPath()
    let drawing=false
    for(const [a,b,c] of line){
      const ahead=(a-x)*cy+(b-z)*sy,depth=ahead*cp+(c-y)*sp
      if(depth<5){drawing=false;continue}
      const right=(b-z)*cy-(a-x)*sy,up=(c-y)*cp-ahead*sp
      const px=w/2+f*(right*cr-up*sr)/depth,py=h/2-f*(up*cr+right*sr)/depth
      if(drawing)ctx.lineTo(px,py)
      else ctx.moveTo(px,py)
      drawing=true
    }
    for(const [size,opacity,color] of [[17,.12,'#95beff'],[6,.36,'#b5d9ff'],[2,1,'#ffffff']]){
      ctx.lineWidth=Math.max(.65,size*(i?.42:1)*h/900)
      ctx.strokeStyle=color
      ctx.globalAlpha=Math.sqrt(power)*opacity
      ctx.stroke()
    }
  }
  ctx.restore()
}
