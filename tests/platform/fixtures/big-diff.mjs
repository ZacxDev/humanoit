// Deliberately fails a strict equality assertion on two small photo-shaped
// objects (24x24 RGBA): run only by test-timeout.test.mjs. Without the
// bounded-assert preload assert prints a full diff of both pixel buffers
// (a few hundred MB here; past 2 GiB for a 200x200 photo).
import assert from 'node:assert/strict'
import {test} from 'node:test'

test('fails on a pixel buffer',()=>{
  const data=Uint8ClampedArray.from({length:24*24*4},(_,i)=>i*7%251)
  assert.equal({width:24,height:24,data},{width:24,height:24,data:data.map(v=>v+1)})
})
