// Receive-only Pixel Streaming 2. Input and ownership remain on the flight WebSocket.
export function receive(streamerId,video,onFrame,onStatus){
  let closed=false,retry,session
  video.muted=true
  video.autoplay=true
  video.playsInline=true
  function connect(){
    const ws=new WebSocket('ws://127.0.0.1:18765')
    const pc=new RTCPeerConnection({iceServers:[],bundlePolicy:'max-bundle'})
    let timer,callback,reader,ended=false,chain=Promise.resolve(),pending=[],last=performance.now()
    const send=message=>{if(ws.readyState===1)ws.send(JSON.stringify(message))}
    function end(){
      if(ended)return
      ended=true
      clearInterval(timer)
      reader?.cancel().catch(()=>{})
      if(callback!=null)video.cancelVideoFrameCallback(callback)
      ws.close()
      pc.close()
      video.srcObject=null
      if(!closed){
        onStatus('信令重连中')
        retry=setTimeout(connect,1000)
      }
    }
    session=end
    function frame(now,meta){
      if(ended)return
      callback=video.requestVideoFrameCallback(frame)
      last=performance.now()
      onFrame(video,now,meta)
    }
    // A hidden flight tab may stop presenting video even while RTP is arriving.
    // Consume the fleet track directly, without relying on compositor callbacks.
    async function pump(){
      try{
        while(!ended){
          const {value,done}=await reader.read()
          if(done)break
          try{
            last=performance.now()
            if(!ended)onFrame(value,last)
          }finally{value.close()}
        }
      }catch(err){if(!ended)console.warn('Fleet track',err.message)}
      finally{end()}
    }
    pc.ontrack=({track,receiver})=>{
      if(track.kind!=='video')return
      if('jitterBufferTarget' in receiver)receiver.jitterBufferTarget=0
      track.onended=end
      if(streamerId==='Fleet'&&globalThis.MediaStreamTrackProcessor){
        try{
          reader=new MediaStreamTrackProcessor({track,maxBufferSize:1}).readable.getReader()
          pump()
          return
        }catch(err){console.warn('Fleet video fallback',err.message)}
      }
      video.srcObject=new MediaStream([track])
      video.play().catch(err=>{if(!ended)console.warn(streamerId,err)})
      callback=video.requestVideoFrameCallback(frame)
    }
    pc.onicecandidate=({candidate})=>{if(candidate)send({type:'iceCandidate',candidate:candidate.toJSON()})}
    pc.onconnectionstatechange=()=>{
      if(pc.connectionState==='failed')end()
    }
    async function signal(msg){
      if(ended)return
      switch(msg.type){
        case 'config':send({type:'listStreamers'});break
        case 'streamerList':
          if(msg.ids.includes(streamerId))send({type:'subscribe',streamerId})
          else setTimeout(()=>send({type:'listStreamers'}),700)
          break
        case 'offer':{
          await pc.setRemoteDescription({type:'offer',sdp:msg.sdp})
          const answer=await pc.createAnswer()
          if(!/m=video [1-9]/.test(answer.sdp))throw Error('浏览器不支持当前视频编码')
          await pc.setLocalDescription(answer)
          send({type:'answer',sdp:pc.localDescription.sdp})
          for(const c of pending)await pc.addIceCandidate(c)
          pending=[]
          break
        }
        case 'iceCandidate':
          if(!pc.remoteDescription)pending.push(msg.candidate)
          else await pc.addIceCandidate(msg.candidate)
          break
        case 'ping':send({type:'pong',time:msg.time});break
        case 'streamerDisconnected':case 'disconnectPlayer':end();break
      }
    }
    ws.onmessage=e=>{chain=chain.then(()=>signal(JSON.parse(e.data))).catch(err=>{
      if(!ended)console.warn('Pixel Streaming',streamerId,err.message)
      end()
    })}
    ws.onclose=end
    ws.onerror=end
    timer=setInterval(()=>{
      if((reader||!document.hidden)&&performance.now()-last>10000)end()
    },2000)
  }
  connect()
  return ()=>{closed=true;clearTimeout(retry);session()}
}

// Fleet has 16 extra rows. Decode only the guard band, not the whole frame.
export function tagReader(){
  const strip=document.createElement('canvas')
  strip.width=32;strip.height=1
  const ctx=strip.getContext('2d',{willReadFrequently:true})
  return video=>{
    const w=video.displayWidth??video.videoWidth,h=video.displayHeight??video.videoHeight
    if(!w||!h)return 0
    ctx.drawImage(video,0,4*h/736,w,8*h/736,0,0,32,1)
    const rgba=ctx.getImageData(0,0,32,1).data
    let seq=0
    for(let i=0;i<16;i++){
      const delta=rgba[i*4]-rgba[(i+16)*4]
      if(Math.abs(delta)<90)return 0
      if(delta>0)seq|=1<<i
    }
    return seq
  }
}
