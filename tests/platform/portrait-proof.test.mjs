import test from 'node:test'
import assert from 'node:assert/strict'
import {options,checkViews} from '../../scripts/fit/portrait-proof.mjs'

import {faceFrame} from '../../scripts/fit/front-landmarks.mjs'

const args=['candidate.face.json','--reference','ref.png','--out','proof']
test('portrait proofs require a local editor and support a binary baseline',()=>{
  const opt=options([...args,'--baseline','prior.face','--url','http://127.0.0.1:5848/editor'])
  assert.deepEqual(opt.inputs,{reference:'ref.png',baseline:'prior.face',candidate:'candidate.face.json'})
  assert.equal(opt.origin,'http://127.0.0.1:5848')
  for(const url of [undefined,'https://example.org','http://localhost.example.org','http://user@localhost'])
    assert.throws(()=>options(args,url),/loopback|Usage/)
  assert.throws(()=>options(args.slice(0,3),'http://localhost'),/Usage/)
})
test('camera lock applies across both identity and expression changes',()=>{
  const low={view:'low',cameraKey:'l'},front={view:'front',cameraKey:'f'}
  checkViews([front,low,{...low,shade:'clay'},{...front,expression:{jawOpen:.65}}])
  assert.throws(()=>checkViews([front,{...front,role:'candidate',cameraKey:'changed'}]),/Camera changed/)
  assert.throws(()=>checkViews([{view:'low'}]),/Camera changed/)
})


test('front diagnostics remove scale and roll but retain each pupil’s inward error',()=>{
  const points=[]
  for(const [id,x,y] of [
    [33,-120,0],[133,-60,0],[362,60,0],[263,120,0],[468,-86,0],[473,86,0],
    [159,-90,-13],[145,-90,13],[386,90,-14],[374,90,14],
    [2,0,116],[152,0,298],[61,-68,176],[291,68,176],[13,0,182],[14,0,184]
  ])points[id]={x:(.8*x-.6*y)/400,y:-(.6*x+.8*y)/400,confidence:1}
  const {measurements}=faceFrame(points,800,800)
  const expected={leftInward:4,rightInward:4,leftOpening:26,rightOpening:28,noseBaseY:116,chinY:298,mouthY:183,mouthWidth:136,lipOpening:2}
  for(const [id,value] of Object.entries(expected))assert(Math.abs(measurements[id]-value)<1e-6,id)
  points[473].confidence=0
  assert.throws(()=>faceFrame(points,800,800),/Incomplete/)
})
