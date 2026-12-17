import assert from 'node:assert/strict'

// The second tower patrol enters from the opposite end of the inspection leg.
// Closing the loop must still give the exact same edges in the reverse order.
export function assertPaired(a,b) {
  const start=a.findIndex(([x,z])=>x===b[0][0] && z===b[0][1])
  assert(start>=0)
  assert.equal(a.length,b.length)
  for(let i=0;i<a.length;i++)assert.deepEqual(b[i],a[(start-i+a.length)%a.length])
}
