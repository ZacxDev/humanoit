import {paintEye} from '../../portrait/eye-settings.js'

// Eye material written by the appearance fit with the photo's iris colour.
// eyeVeins 0: the sclera veins stay off. The default (40) draws red vessels
// on every matched face, and a face photo at match resolution shows no
// vessels to fit. Chosen on the 10 derivation rows of the match eval (probe
// renders of each row's matched look, sclera CIELAB a* against the photo's):
// median |render - photo| a* 5.34 at 40, 5.32 at 20, 5.08 at 10, 4.77 at 0.
// At 0 the vessel reach has no effect, so it keeps the user's value.
export const MATCHED_EYE={eyeRing:69,eyeWetness:70,eyeIrisDepth:60,eyeFibres:74,eyeVeins:0}

// Writes the iris colour and MATCHED_EYE to both eyes (clearing per-side
// overrides of those fields, as the Eye panel's 'both' does).
export function matchedEyes(look,iris){
  look.eyeSource='studio'
  for(const [k,v] of Object.entries({eyeColor:iris,...MATCHED_EYE}))paintEye(look,'both',k,v)
  return look
}
