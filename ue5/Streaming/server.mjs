import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {existsSync,mkdirSync,unlinkSync,writeFileSync} from 'node:fs'
const require=createRequire(import.meta.url)
const {SignallingServer,InitLogging}=require('@epicgames-ps/lib-pixelstreamingsignalling-ue5.8')
const saved=fileURLToPath(new URL('../Saved/Streaming/',import.meta.url))
mkdirSync(saved,{recursive:true})
InitLogging({logDir:saved,logMaxSize:'4m',logMaxFiles:3})
const host='127.0.0.1'
const origins=new Set(['http://127.0.0.1:8081','http://localhost:8081'])
const server=new SignallingServer({
  streamerPort:18764,playerPort:18765,maxSubscribers:2,peerOptions:{iceServers:[]},
  streamerWsOptions:{host,verifyClient:({origin})=>!origin||origin==='http://127.0.0.1'||origin==='http://127.0.0.1:18764'},
  playerWsOptions:{host,verifyClient:({origin})=>origins.has(origin)}
})
const stop=saved+'stop-'+process.pid
let idle=Date.now()
setInterval(()=>{
  if(server.streamerRegistry.streamers.length)idle=Date.now()
  if(existsSync(stop)){unlinkSync(stop);process.exit(0)}
  if(Date.now()-idle>180000)process.exit(0)
},1000)
writeFileSync(saved+'pid',String(process.pid))
