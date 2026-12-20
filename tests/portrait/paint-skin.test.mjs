import test from 'node:test'
import assert from 'node:assert/strict'
import {skinMask} from '../../src/portrait/paint-skin.js'

// Sample in face-chart coordinates, independent of the output resolution.
function pixel({data,channels,size},x,y,channel=0){
  const i=Math.floor(x*size/512),j=Math.floor(y*size/512)
  return data[channels*(j*size+i)+channel]
}

test('Foundation protects the mouth and eyes and gives concealer its own under-eye channel',async()=>{
  const mask=await skinMask('Foundation')
  assert.equal(mask.channels,2)
  assert.equal(mask.data.length,2*mask.size**2)
  assert.equal(pixel(mask,256,300),0)
  assert.equal(pixel(mask,256,120),255)
  for(const x of [194,318]){
    assert.ok(pixel(mask,x,194)<180)
    assert.equal(pixel(mask,x,194,1),0)
    assert.ok(pixel(mask,x,208,1)>220)
    assert.equal(pixel(mask,x,264,1),0)
  }
})

test('Blush sweeps have unique peaks on both cheeks and leave the midline clear',async()=>{
  for(const [id,x,y] of [['Angled',107,229],['Apple',96,261],['LowSweep',109,257],['HighCurve',124,194]]){
    const mask=await skinMask(id)
    assert.equal(mask.channels,1)
    assert.equal(mask.data.length,mask.size**2)
    for(const side of [1,-1]){
      const center=256+x*side
      assert.ok(pixel(mask,center,y)>235,id)
      assert.ok(pixel(mask,center,y)>pixel(mask,center,y+25),id)
      assert.ok(pixel(mask,center,y)>pixel(mask,center,y-25),id)
    }
    assert.equal(pixel(mask,256,y),0)
    assert.equal(pixel(mask,256,300),0)
  }
  await assert.rejects(skinMask('__proto__'),/Unknown skin makeup mask/)
})
