import test from 'node:test'
import assert from 'node:assert/strict'
import {HEAD} from '../../src/head/archive.js'
import {faceMetadata,restoreFaceMetadata} from '../../src/dna/face.js'
import {Writer,descriptor,writeDescriptor} from '../../src/dna/format.js'

// A synthetic eight-LOD descriptor exercises the actual text and size
// boundaries without a character pack, skeleton or imported mesh.
const source=new Writer()
source.text('Test');source.raw(new Uint8Array(6));source.u32(0)
for(const n of [0,0,0,2,4,8,0])source.u16(n)
source.text('');source.text('')
const key='forma.face.v1'
const layers={geom:Uint8Array.of(1,2),defn:Uint8Array.of(3,4)}
const payloads=new Map(Object.entries(layers).map(([k,payload])=>[k,{payload}]))
const zero=new Float32Array(3)
const rig={neutral:head=>({
  head:Float32Array.from(head.localSmoothing?.[0]??zero),
  teeth:zero,eyeLeft:zero,eyeRight:zero,eyelashes:zero,joints:zero
})}
const encode=head=>faceMetadata(rig,head,null,layers)
function reopen(meta,head){
  const desc=descriptor(writeDescriptor(source.result(),'Synthetic',meta,8),8)
  return restoreFaceMetadata(desc,payloads,rig,rig.neutral(head))
}
const controls={preset:'neutral',smoothing:{cheeks:50,paint:{17:-12}},expression:{smile:.42}}
const offsets=value=>Object.fromEntries(Array.from({length:HEAD},(_,i)=>[i,value]))

test('face DNA preserves a full brush layer alongside regional smoothing and ordinary face controls',async()=>{
  const head={...controls,localSmoothing:offsets([-.01234,.06789,-.00123])}
  const meta=await encode(head)
  assert.ok(meta.get(key).length>65536)
  const copy=await reopen(meta,head)
  assert.deepEqual(copy,head)
  assert.deepEqual(await encode(copy),meta)
  copy.localSmoothing[0][0]=1
  assert.equal(head.localSmoothing[0][0],-.01234)
})

test('extra descriptor space cannot be used for unrelated controls or oversized offsets',async()=>{
  const extra=Object.fromEntries(Array.from({length:600},(_,i)=>['field'+i,'a'.repeat(110)]))
  for(const localSmoothing of [undefined,{0:[.02,0,0]}]){
    const head={...controls,...(localSmoothing&&{localSmoothing})}
    const meta=await encode(head)
    assert.deepEqual(await reopen(meta,head),head)
    const oversized={...head,extra}
    assert.equal((await encode(oversized)).size,0)
    const record=JSON.parse(meta.get(key))
    meta.set(key,JSON.stringify({...record,head:oversized}))
    assert.equal(await reopen(meta,head),null)
  }
  const dense={...controls,localSmoothing:offsets([Math.PI/10,Math.E/10,Math.SQRT2/10])}
  assert.ok(JSON.stringify(dense).length>1024*1024)
  assert.equal((await encode(dense)).size,0)
})

test('invalid local edits, changed geometry and mismatched calibration use the native face',async()=>{
  const meta=await encode(controls),record=JSON.parse(meta.get(key))
  for(const localSmoothing of [null,[],{'01':[0,1,2]},{[HEAD]:[0,1,2]},{12:[0,1]},{12:[2,2,2]}]){
    const head={...controls,localSmoothing}
    assert.equal((await encode(head)).size,0)
    meta.set(key,JSON.stringify({...record,head}))
    assert.equal(await reopen(meta,controls),null)
  }
  const sculpt={...controls,localSmoothing:{0:[.2,0,0]}}
  const valid=await encode(sculpt)
  assert.equal(await reopen(valid,controls),null)
  const stale=JSON.parse(valid.get(key))
  stale.hashes[0]='0'.repeat(64)
  valid.set(key,JSON.stringify(stale))
  assert.equal(await reopen(valid,sculpt),null)
})
