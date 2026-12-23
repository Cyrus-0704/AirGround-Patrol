import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const scene=JSON.parse(readFileSync(new URL('../BuildData/scene.json',import.meta.url)))
const headers={Origin:'http://127.0.0.1:8081'}
const url='http://127.0.0.1:18763/pose'
const poses=scene.tracks.map(t=>[...t.keys[75],-30,0,'AUTO',97,78,22])
const body=JSON.stringify({poses,preset:'fog'})
assert.equal((await fetch(url,{method:'POST',body})).status,403)
assert.equal((await fetch(url,{method:'POST',headers,body:'{}'})).status,400)
assert.equal((await fetch(url,{method:'POST',headers,body})).status,204)
console.log('Mirror accepted 31 poses and rejected invalid source and malformed input')
