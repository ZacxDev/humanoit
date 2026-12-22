// The colour correction for a designed (procedural) strand shell: hair built by
// the hair design tools (design/fit.js finishDesign marks it shellTint:true),
// whether the photo match drafted it or the wizard's hair design applied it.
// Under studio light that dense shell renders compressed: light hair comes out
// darker and duller, dark hair lighter. Fitted on the 10 derivation rows of the
// round-2 photo-match eval (8 took the draft path; least squares, 2 s.f.), the
// render's hair reads, in CIELAB against the tint it is given:
//   L = 7.6 + 0.66 L(tint)   (bonanni, bursche, n_ascalon, n_levandowski,
//                             redelf, smilefreck, smilingmodel, smithlake)
//   chroma = 0.66 chroma(tint)   (median render/tint ratio, 7 rows with chroma > 6)
//   hue = hue(tint) - 7.0 deg    (median, same 7 rows)
// shellTint inverts the fit: the tint whose render reads as the given colour.
// Lightness clamps to 0..100 and fromLab clips the gamut, so a near-black or
// near-white colour is matched only as far as the shell can go.
//
// The strand renderers (render.js, locks/render.js) apply it; the look keeps
// the true colour, so brows, lashes, exports and other cuts are unaffected.
import {toLab,fromLab} from '../math/cielab.js'

export const SHELL_L_OFFSET=7.6,SHELL_L_GAIN=.66,SHELL_CHROMA_GAIN=.66,SHELL_HUE_SHIFT=-7
export function shellTint(hex){
  if(!/^#[0-9a-f]{6}$/i.test(hex??''))return hex
  const n=parseInt(hex.slice(1),16)
  const [L,a,b]=toLab([n>>16,(n>>8)&255,n&255])
  const C=Math.hypot(a,b)/SHELL_CHROMA_GAIN,h=Math.atan2(b,a)-SHELL_HUE_SHIFT*Math.PI/180
  const L1=Math.min(100,Math.max(0,(L-SHELL_L_OFFSET)/SHELL_L_GAIN))
  return '#'+fromLab([L1,C*Math.cos(h),C*Math.sin(h)]).map(v=>Math.round(v).toString(16).padStart(2,'0')).join('')
}
// The colour a strand renderer draws for `hex` on this groom.
export const strandTint=(groom,hex)=>groom?.shellTint===true?shellTint(hex):hex
