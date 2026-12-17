// W3C standard mapping (Xbox). All movement is in the aircraft's own reference frame.
const clip=(v,lo=-1,hi=1)=>Number.isFinite(v)?Math.min(hi,Math.max(lo,v)):0
const down=(pad,i)=>pad.buttons[i]?.pressed || pad.buttons[i]?.value>.5
function stick(x,y) {
  const length=Math.hypot(x,y)
  if (length<=.14) return [0,0]
  const gain=(Math.min(1,(length-.14)/.86)**1.35)/length
  return [x*gain,y*gain]
}
export function readSticks(pad) {
  const [lx,ly,rx,ry]=pad.axes.map(v=>clip(v))
  const [right,forward]=stick(lx,-ly)
  const [lookX,lookY]=stick(rx,ry)
  const trigger=i=>clip((pad.buttons[i].value-.04)/.96,0,1)
  return {lookX,lookY,right,forward,turn:Number(down(pad,5))-Number(down(pad,4)),
    lift:Number(down(pad,0))-Number(down(pad,1)),brake:trigger(6),boost:trigger(7)}
}

export function controller() {
  try {
    const pads=Array.from(navigator.getGamepads?.()||[])
    return pads.find(p=>p?.connected && p.mapping==='standard' && p.axes.length>=4 && p.buttons.length>=8)
  } catch { return null }
}

// A monotonic clock and a post-launch neutral gate keep the two inward sticks from
// becoming real sideways motion or camera commands after the lease is granted.
export class XboxPilot {
  constructor(){
    this.reset()
  }
  reset(keepDriver=false){
    this.started=null
    this.motion=null
    this.using=keepDriver && this.using
    this.neutral=true
    this.launched=false
    this.r3=false
    this.last=null
  }
  poll(pad,state,now,driving) {
    const identity=pad && state ? pad.id+'/'+pad.index+'/'+state.id : ''
    const gap=this.last===null ? 0 : now-this.last
    if(!identity || identity!==this.identity || gap>1500) {
      const lost=this.using
      this.reset()
      this.identity=identity
      if(lost)return 'RELEASE_CONTROL'
      if(!identity)return
    } else if(gap>350) this.reset(true) // Keep the same device, require neutral before further input.
    this.last=now
    const parked=!state.ground && (state.mode==='LANDED' || state.onGround && !state.takingOff)
    const inner=pad.axes[0]>=.62 && pad.axes[2]<=-.62
    const axes=readSticks(pad)
    const x=down(pad,2),y=down(pad,3),r3=down(pad,11)
    const recenter=r3 && !this.r3
    this.r3=r3
    // Clicking a tilted stick must not immediately pan the camera away again.
    if(r3) axes.lookX=axes.lookY=0
    const moved=!!(axes.forward||axes.right||axes.turn||axes.lift||axes.lookX||axes.lookY)
    const centered=!moved&&!axes.brake&&!axes.boost&&!x&&!y&&!r3
    if (this.neutral && centered) this.neutral=false
    if (this.launched) {
      // Send the launch bit through the first authenticated MANUAL_MOVE, never a raw key.
      if (!parked || state.takingOff) {
        this.launched=false
        this.motion=null
      } else {
        if(now-this.launchAt>2200) {this.reset();return 'RELEASE_CONTROL'}
        return
      }
    }
    if(recenter && !this.neutral && !x && !y) {
      this.started=null
      this.motion=this.using && driving && !state.takingOff ? axes : null
      return 'CAMERA_ROTATE'
    }
    if(parked) {
      this.motion=null
      if(!inner || x || y || r3) {
        this.started=null
        return
      }
      this.started??=now
      const elapsed=now-this.started
      if(elapsed<3000) return
      this.started=null
      this.using=this.launched=this.neutral=true
      this.launchAt=now
      this.motion={takeoff:true}
      return driving ? undefined : 'TAKE_CONTROL'
    }
    this.started=null
    if(this.neutral) {
      this.motion=null
      return
    }
    if(x||y) {
      this.reset()
      return x?'RETURN_HOME':'AUTO_PATROL'
    }
    if(state.takingOff) {
      this.motion=null
      return
    }
    const engage=moved || axes.brake>0
    if (engage) this.using=true
    this.motion=this.using ? axes : null
    if (engage && !driving) return 'TAKE_CONTROL'
  }
}
