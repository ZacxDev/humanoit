import {test} from 'node:test'
import assert from 'node:assert/strict'
import {matchedEyes} from '../../src/app/appearance/eye-look.js'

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

// estimate() hands matchedEyes a shallow copy of the user's look, so the
// per-side overrides must not be cleared in the user's own object: the fit
// may still be rejected.
test('matched eyes: the per-side overrides of the look it was copied from are left alone',()=>{
  const user={eyeVeins:40,eyeSides:{left:{eyeVeins:90,eyePupil:30}}}
  const look={...user}
  matchedEyes(look,'#62876c')
  assert.deepEqual(user.eyeSides,{left:{eyeVeins:90,eyePupil:30}})
  assert.deepEqual(look.eyeSides,{left:{eyePupil:30}})
})
