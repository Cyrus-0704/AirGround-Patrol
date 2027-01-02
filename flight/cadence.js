// Drive the simulator when the monitor or an inactive tab stops requesting repaints.
// A single outstanding tick avoids catch-up bursts when the GPU is busy.
let pending = false
self.onmessage = () => { pending = false }
setInterval(() => {
  if (pending) return
  pending = true
  self.postMessage(0)
}, 4)
