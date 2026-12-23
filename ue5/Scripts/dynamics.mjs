/** Keep the standard game path free of watchers and other development overhead. */
import {createInterface} from 'node:readline'
if(process.env.LINXUN_DEV_HOT==='1'){
 await import('../Dev/hot.mjs')
}else{
 const {createSimulation}=await import('./simulation.mjs')
 const sim=createSimulation()
 for await(const line of createInterface({input:process.stdin})){
  process.stdout.write(JSON.stringify(sim.step(JSON.parse(line)))+'\n')
 }
}
