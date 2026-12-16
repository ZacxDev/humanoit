import {test} from 'node:test'
import assert from 'node:assert/strict'
import {classify} from '../../src/app/match-image/classify.js'
import {planMatch} from '../../src/app/match-image/plan.js'
import {detected} from './fixtures/match-image-real.mjs'

// Regressions from real MediaPipe output (see the fixture header).

test('real back view (head to mid-thigh) → Back; pose only, hidden legs untouched',()=>{
  const c=classify(detected('back'))
  assert.equal(c.face,null)
  assert.equal(c.view.angle,'Back')
  assert.deepEqual([c.regions.torso.status,c.regions.arms.status,c.regions.legs.status],['apply','apply','absent'])
  const p=planMatch(c)
  assert.deepEqual(p.steps,[{region:'body',face:false,angle:'Back',scope:'pose'}])
  for(const path of ['angles.thigh_l','angles.calf_r','pose','targets'])assert.ok(!p.allowedPaths.includes(path),path)
  assert.ok(p.allowedPaths.includes('angles.upperarm_l'))
  for(const k of [25,26,27,28])assert.ok(!p.visibleJoints.has(k),k)
})

test('real slightly turned portrait (Mona Lisa crop) → front band, face shape fitted',()=>{
  const c=classify(detected('face'))
  assert.equal(c.closeUp,true)
  assert.equal(c.face.band,'front')
  assert.ok(c.face.yaw<-10&&c.face.yaw>-20,'yaw '+c.face.yaw)
  assert.deepEqual(planMatch(c).steps.filter(s=>s.region==='face'),[{region:'face',face:true,angle:'Front',scope:'face',mouthAware:true}])
})

test('real full-length front (David) stays Front with body + pose',()=>{
  const c=classify(detected('david'))
  assert.equal(c.view.angle,'Front')
  assert.equal(c.closeUp,false)
  assert.deepEqual(Object.values(c.regions).map(r=>r.status),['apply','apply','apply','apply','apply'])
  const p=planMatch(c)
  assert.deepEqual(p.steps,[{region:'body',face:false,angle:'Front',scope:'both'}])
  assert.deepEqual(p.notes,['Face shape skipped (needs a close-up)'])
})
