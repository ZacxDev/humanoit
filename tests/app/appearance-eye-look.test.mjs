import {test} from 'node:test'
import assert from 'node:assert/strict'
import {matchedEyes,MATCHED_EYE} from '../../src/app/appearance/eye-look.js'

test('matched eyes: iris colour, sclera veins off, other eye material as before',()=>{
  const look={eyeVeins:40,eyeVesselReach:65,eyeColor:'#845229',skin:'#c8a08c'}
  const out=matchedEyes(look,'#62876c')
  assert.equal(out,look)
  assert.deepEqual(look,{eyeVeins:0,eyeVesselReach:65,eyeColor:'#62876c',skin:'#c8a08c',eyeSource:'studio',
    eyeRing:69,eyeWetness:70,eyeIrisDepth:60,eyeFibres:74})
})

test('matched eyes: a per-side veins override is cleared, other per-side fields kept',()=>{
  const look={eyeVeins:40,eyeSides:{left:{eyeVeins:90,eyePupil:30},right:{eyeColor:'#112233'}}}
  matchedEyes(look,'#62876c')
  assert.deepEqual(look.eyeSides,{left:{eyePupil:30},right:{}})
  assert.equal(look.eyeVeins,0)
})

test('MATCHED_EYE is the pinned material',()=>{
  assert.deepEqual(MATCHED_EYE,{eyeRing:69,eyeWetness:70,eyeIrisDepth:60,eyeFibres:74,eyeVeins:0})
})
