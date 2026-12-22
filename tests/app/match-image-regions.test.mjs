import {test} from 'node:test'
import assert from 'node:assert/strict'
import {classify} from '../../src/app/match-image/classify.js'
import {planMatch} from '../../src/app/match-image/plan.js'
import {evalRow} from './fixtures/match-eval-regions.mjs'

// Region classes on real pose landmarks from the photo-match evaluation set
// (see the fixture header). Each row was misclassified on fork/main.
const steps=c=>planMatch(c).steps.map(s=>s.region)

test('seated back view, pose reports front-ordered shoulders and no face is found → Back body fit',()=>{
  const c=classify(evalRow('ponytail'))
  assert.equal(c.face,null)
  assert.deepEqual(c.view,{angle:'Back',confidence:.75,width:.374})
  assert.deepEqual(planMatch(c).steps,[{region:'body',face:false,angle:'Back',scope:'pose'}])
})

test('full-length photo, narrow shoulders (0.334) but a 30° face: a turned body, fitted Front; its 107 px face gets no face fits',()=>{
  const c=classify(evalRow('blondefull'))
  assert.equal(c.face.band,'three-quarter')
  assert.deepEqual(c.view,{angle:'Front',confidence:.9,width:.334})
  assert.equal(c.closeUp,false)
  assert.deepEqual(steps(c),['body'])
})

test('head-and-chest portrait (face 0.199 of the image, 239 px) gets the face fits',()=>{
  const c=classify(evalRow('chawla'))
  assert.equal(c.view,null)
  assert.equal(c.closeUp,true)
  assert.deepEqual(steps(c),['head','face','appearance','mouthState','mouth','nose','hair'])
})

test('faces either side of the old 0.25 cutoff get the face fits AND the upper-body fit',()=>{
  // blondegirl 0.249 (fork/main: body only), chari 0.251 (fork/main: both).
  for(const key of ['blondegirl','chari']){
    const c=classify(evalRow(key))
    assert.equal(c.closeUp,true,key)
    assert.equal(c.view.angle,'Front',key)
    assert.deepEqual(steps(c).filter(s=>s==='body'||s==='face'),['body','face'],key)
  }
})

test('a head the pose sees with no face found anywhere, and nothing else to fit: the reason says so',()=>{
  // A head-and-chest pose (chawla's) without its face, as for eval row nazarbayev, a profile
  // the face detector misses: head seen, hips out of frame, arms below apply.
  const head=evalRow('chawla').pose
  const c=classify({pose:head,face:null})
  assert.equal(c.faceHidden,true)
  assert.deepEqual(planMatch(c).notes,['Arms skipped (low confidence)','No face found · the head is side-on or turned away'])
  // A face found: not hidden.
  assert.equal(classify(evalRow('chawla')).faceHidden,false)
})

test('neither detector finds anything: the toast names what they cannot read',async()=>{
  globalThis.window??=new EventTarget()
  const {matchImage}=await import('../../src/app/match-image/index.js')
  const toasts=[]
  const ctx={s:{engine:'epic',head:{},look:{},angles:{}},loading:false,pending:null,motion:{active:false},dom:{busy:{}},
    snapshot:()=>({}),async task(_,fn){return fn()},notify:(...a)=>toasts.push(a)}
  const deps=error=>({decode:async()=>({image:{},release(){}}),detect:async()=>({pose:null,face:null,error}),locked:async()=>false})
  await matchImage(ctx,{},deps('No clear pose'))
  await matchImage(ctx,{},deps('Crop to one person'))
  assert.deepEqual(toasts,[['No face or body found. Side-on and turned-away heads are not detected: try a photo facing the camera.',true],
    ['Crop to one person',true]])
})
