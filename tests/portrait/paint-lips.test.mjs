import assert from 'node:assert/strict'
import test from 'node:test'
import {lipMask} from '../../src/portrait/paint-lips.js'

test('lipstick stays on both rolls, feathers the border and leaves the mouth opening clear',async()=>{
  const bows={}
  for(const id of ['Natural','Hollywood','Cupid']){
    const {size,channels,data}=await lipMask(id)
    assert.equal(size,2048)
    assert.equal(channels,1)
    assert.equal(data.length,size*size)
    const at=(x,y)=>data[y*size+x]
    for(const x of [940,1024,1108]){
      assert.equal(at(x,1160),255)
      assert.equal(at(x,1200),0)
      assert.equal(at(x,1240),255)
      assert.equal(at(x,1100),0)
      assert.equal(at(x,1320),0)
    }
    for(const x of [600,1450])assert.equal(at(x,1200),0)
    const dip=at(1024,1125)
    assert.ok(dip>0&&dip<at(1064,1125))
    bows[id]=dip
    assert.deepEqual((await lipMask(id)).data,data)
  }
  assert.ok(bows.Cupid<bows.Natural&&bows.Natural<bows.Hollywood)
  await assert.rejects(lipMask('None'),/Unknown lipstick style/)
})
