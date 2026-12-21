import test from 'node:test'
import assert from 'node:assert/strict'
import {catalog,slotKeys,levels,slotTitle} from '../../src/studio/material-layout.js'
import {qualitySet,changeProfile,verifiedQuality} from '../../src/studio/quality.js'

test('each export slot has one binding and every face level has exactly one skin',()=>{
  const bindings=new Set()
  for(const key of slotKeys){
    const entry=catalog[key]
    assert.ok(slotTitle[key])
    assert.ok(entry.material.startsWith('Humanoit/'))
    assert.ok(entry.levels.length>0&&entry.levels.every(level=>levels.includes(level)))
    assert.ok(!bindings.has(entry.slot))
    bindings.add(entry.slot)
  }
  assert.equal(bindings.size,14)
  for(const level of levels){
    const visible=slotKeys.filter(key=>catalog[key].levels.includes(level))
    assert.deepEqual(visible.filter(key=>levels.includes(key)),[level])
    assert.ok(visible.filter(key=>key.startsWith('Eyelashes')).length<=1)
  }
})

test('all built-in quality flags survive project reload and reset independently',()=>{
  for(const [i,base] of qualitySet().profiles.entries()){
    const q=qualitySet(base.name),p=q.profiles[i]
    for(const key of Object.keys(p.flags)){
      p.flags[key]=typeof p.flags[key]==='boolean'?!p.flags[key]:95
    }
    p.post.MotionBlurAmount=.5
    p.post.MotionBlurMax=6
    p.optics.fstop=2.8
    const copy=verifiedQuality(JSON.parse(JSON.stringify(q)))
    assert.deepEqual(copy,q)
    assert.deepEqual(changeProfile(copy,'reset'),base)
    assert.deepEqual(copy,qualitySet(base.name))
    assert.equal(p.post.MotionBlurMax,6)
  }
})
