// The 60+ preset leaves a small scheduling margin. HUD rates are measured, never targets.
export const profiles = [
  [640,360,10],[640,360,20],[640,360,64],
  [1280,720,15],[1280,720,30],[1280,720,64]
].map(([width,height,fps])=>({width,height,fps,key:height+'-'+fps}))

export function qualityOptions(select) {
  for (const {width,height,fps,key} of profiles)
    select.add(new Option(width+' × '+height+' · '+(fps===64?'60+':fps)+' FPS',key))
  select.value='360-20'
}
