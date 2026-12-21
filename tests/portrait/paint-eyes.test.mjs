import test from 'node:test'
import assert from 'node:assert/strict'
import {eyeMask} from '../../src/portrait/paint-eyes.js'

function sample({data,size},x,y,channel=1){
  return data[2*(y*size+x)+channel]
}

test('Liner placement follows both lids and leaves the bridge and tear ducts clear',async()=>{
  const thin=await eyeMask('ThinLiner'),full=await eyeMask('FullThinLiner')
  for(const mask of [thin,full]){
    for(const x of [787,1260])assert.ok(sample(mask,x,760)>200)
    for(const x of [877,1024,1170])assert.equal(sample(mask,x,783),0)
  }
  for(const x of [787,1260]){
    assert.equal(sample(thin,x,798),0)
    assert.ok(sample(full,x,798)>60)
  }
})

test('Soft shadow keeps the fine liner, while the cat eye sweeps toward the temple',async()=>{
  const thin=await eyeMask('ThinLiner'),soft=await eyeMask('SoftSmokey'),cat=await eyeMask('CatEye')
  for(const x of [787,1260]){
    assert.equal(sample(soft,x,760),sample(thin,x,760))
    assert.ok(sample(soft,x,730,0)>sample(thin,x,730,0)+90)
  }
  for(const x of [657,1390]){
    assert.ok(sample(cat,x,746)>160)
    assert.equal(sample(thin,x,746),0)
  }
})

test('Smudged styles keep the tear duct clear and preserve independent pigment choices',async()=>{
  for(const id of ['PandaSmudge','DramaticSmudge','DoubleMod']){
    const mask=await eyeMask(id)
    for(const x of [877,1170]){
      assert.equal(sample(mask,x,783,0),0)
      assert.equal(sample(mask,x,783,1),0)
    }
    assert.ok(sample(mask,1260,730,0)>100)
    assert.equal(sample(mask,1260,730)>200,id==='DramaticSmudge')
    assert.equal(sample(mask,1260,760)>200,id!=='PandaSmudge')
  }
  await assert.rejects(eyeMask('unknown'),/Unknown eye makeup/)
})
