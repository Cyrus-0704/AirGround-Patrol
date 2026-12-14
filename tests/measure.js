// Run in the ground console's DevTools, after the three videos connect. Evaluating
// patrolMeasurement() returns a snapshot. It reads decoded frames and gateway messages.
(() => {
  if (window.patrolMeasurement) return
  const started = Date.now()
  const hist = () => new Map()
  const video = [hist(),hist(),hist()], rtt = hist(), inference = hist(), render = hist()
  const last = [0,0,0], longest = [0,0,0], sizes = new Set(), runs = new Set()
  const timestamps = [0,0,0], outOfOrder = [0,0,0]
  const observed = new WeakSet()
  const intervals = []
  let errors = 0, collisions = 0, visits = 0, live = 0, stale = 0
  let controlCloses = 0, lastStatus = 0, maxStatusGap = 0
  let observerVisible=0,observerHidden=0
  function mark(h,value) {
    if (Number.isFinite(value)) h.set(value,(h.get(value)||0)+1)
  }
  function summarize(h) {
    const n = [...h.values()].reduce((a,b)=>a+b,0)
    if (!n) return {count:0}
    let sum=0,seen=0,low,median,p95
    for (const [value,count] of [...h].sort(([a],[b])=>a-b)) {
      sum+=value*count
      seen+=count
      if (low===undefined && seen>=n*.05) low=value
      if (median===undefined && seen>=n*.5) median=value
      if (p95===undefined && seen>=n*.95) p95=value
    }
    return {count:n,mean:+(sum/n).toFixed(3),p05:low,median,p95}
  }
  const send=WebSocket.prototype.send
  WebSocket.prototype.send=function(data) {
    if (!observed.has(this) && this.url.endsWith('/ws')) {
      observed.add(this)
      this.addEventListener('close',()=>controlCloses++)
      this.addEventListener('message',ev=>{
        const m=JSON.parse(ev.data)
        if (m.type==='FLIGHT_PONG') mark(rtt,Date.now()-m.time)
        if (m.type==='TELEMETRY') {
          runs.add(m.run_id)
          if (m.observer===true) observerVisible++
          if (m.observer===false) observerHidden++
          if(m.fps>0) mark(render,m.fps)
        }
        if (m.type==='AI') {
          if (m.error) errors++
          else mark(inference,m.ms)
        }
        if (m.type==='CLUSTER') {
          visits++
          if (m.total!==10000 || m.idle+m.failed+m.running!==10000) collisions++
        }
        if (m.type==='STATUS') {
          const now=Date.now()
          if (lastStatus) maxStatusGap=Math.max(maxStatusGap,now-lastStatus)
          lastStatus=now
          if (m.flight && m.compute && !m.replay) live++
          else stale++
        }
      })
    }
    return send.call(this,data)
  }
  const blit=CanvasRenderingContext2D.prototype.drawImage
  CanvasRenderingContext2D.prototype.drawImage=function(...args) {
    const result=blit.apply(this,args)
    if (args[0] instanceof VideoFrame && this.canvas.closest('#streams')) {
      const n=[...document.querySelectorAll('#streams canvas')].indexOf(this.canvas)
      if (n>=0 && n<3) {
        const now=Date.now()
        if (last[n]) longest[n]=Math.max(longest[n],now-last[n])
        last[n]=now
        const frame=args[0]
        if (frame.timestamp<=timestamps[n]) { outOfOrder[n]++; return result }
        timestamps[n]=frame.timestamp
        sizes.add(frame.displayWidth+'x'+frame.displayHeight)
        mark(video[n],Math.round(now-frame.timestamp/1000))
      }
    }
    return result
  }
  function measure() {
    const seconds=(Date.now()-started)/1000
    return {started:new Date(started).toISOString(),seconds,runs:[...runs],resolutions:[...sizes],
      video:video.map((h,i)=>{
        const stats=summarize(h)
        return {...stats, fps:+(stats.count/seconds).toFixed(3),repeated_or_reordered:outOfOrder[i],
          max_gap_ms:longest[i],last_seen_ms:last[i] ? Date.now()-last[i] : null}
      }), rtt_ms:summarize(rtt),render_fps:summarize(render),ai_ms:summarize(inference),
      failed_inferences:errors,cluster_samples:visits,invalid_resource_totals:collisions,
      status_online:live,status_offline:stale,control_socket_closes:controlCloses,
      observer_visible_samples:observerVisible,observer_hidden_samples:observerHidden,
      longest_status_gap_ms:lastStatus ? Math.max(maxStatusGap,Date.now()-lastStatus) : null}
  }
  setInterval(()=>intervals.push(measure()),60000)
  window.patrolMeasurement=()=>({...measure(),intervals})
})()
