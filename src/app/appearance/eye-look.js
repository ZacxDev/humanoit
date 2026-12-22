import {paintEye} from '../../portrait/eye-settings.js'

// Eye material written by the appearance fit with the photo's iris colour.
// eyeVeins 0: the sclera veins stay off. The default (40) draws red vessels
// on every matched face, and a face photo at match resolution shows no
// vessels to fit. Chosen on the 10 derivation rows of the match eval: 0 gave
// the closest sclera redness to the photos (grid 40/20/10/0; numbers in the
// commit). At 0 the vessel reach has no effect, so it keeps the user's value.
export const MATCHED_EYE={eyeRing:69,eyeWetness:70,eyeIrisDepth:60,eyeFibres:74,eyeVeins:0}

// Writes the iris colour and MATCHED_EYE to both eyes (clearing per-side
// overrides of those fields, as the Eye panel's 'both' does). The overrides
// are copied first: look is a shallow copy of the user's look, and the fit
// may still be rejected.
export function matchedEyes(look,iris){
  if(look.eyeSides)look.eyeSides=structuredClone(look.eyeSides)
  look.eyeSource='studio'
  for(const [k,v] of Object.entries({eyeColor:iris,...MATCHED_EYE}))paintEye(look,'both',k,v)
  return look
}
