import {strandTint} from '../../hair-studio/shell-tint.js'
// Make a groom render the photo's hair colour. The hair shader
// (hair-studio/render.js) mixes the base colour with the groom's own accent
// along the strand, dyes the roots with rootColor, and adds a grey sheen
// scaled by gloss that does not depend on the pigment. A library style's
// accent and roots would override the sample, and on dark hair the sheen
// dominates: cap gloss by the sample's luminance (a near-black sample gets
// about 10 instead of a style's 36). Pure.
export const GLOSS_PER_LUMA=1.2,GLOSS_MIN=8
const luma=hex=>{
  const n=parseInt(hex.slice(1),16)
  return .2126*(n>>16)+.7152*((n>>8)&255)+.0722*(n&255)
}
export function pigmentGroom(groom,color){
  if(!groom||!/^#[0-9a-f]{6}$/i.test(color))return groom
  // The sheen cap follows the colour the strands are drawn with (shell-tint.js).
  const cap=Math.max(GLOSS_MIN,Math.round(GLOSS_PER_LUMA*luma(strandTint(groom,color))))
  return {...groom,accent:color,rootColor:color,
    ...(Number.isFinite(groom.gloss)?{gloss:Math.min(groom.gloss,cap)}:{})}
}
