// Convert a local fit to the editable material controls. The source is
// optional, the resulting identity stays in the private profile package.
import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {Color} from 'three'
import {toes} from '../src/extremities/controls.js'

const percent=value=>Math.round(100*Math.min(1.5,Math.max(0,value)))
export async function fitFootsieLook(ideal,runtimeDir){
  const fit=JSON.parse(await readFile(join(runtimeDir,'take01-fit.json'),'utf8'))
  const {gloss,texture,pigment,warmth,veins,bone,adipose,tendons,activity,pressure,ao}=fit.values
  if(![gloss,texture,pigment,warmth,veins,bone,adipose,tendons,activity,pressure,ao].every(Number.isFinite))
    throw Error('Missing finish values in the fitted study.')
  // Short translucent plates. Preserve all fitted dimensions and transfer
  // a weak local tint independently of the character's global nail polish.
  const nail=new Color(0xf1c7c3).lerp(new Color(0xf8baa6),warmth)
  const rgb=nail.getHexString().match(/../g).map(hex=>parseInt(hex,16))
  for(const side of ['left','right']){
    const target=ideal[side]
    Object.assign(target.digits,{
      toePlates:100,toePlateTint:24,toePlateRed:rgb[0],toePlateGreen:rgb[1],toePlateBlue:rgb[2],
      toePlateGloss:Math.round(43*gloss-17),toePlateContact:68,toePlateTranslucency:62,
      toePlateIvory:12,toePlateSatin:21
    })
    // The fitted cage already contains the resting relief. Reserve a
    // small amount of incremental height for tendon motion and pressure.
    target.detail={
      studySkin:100,tendon:percent(.16*tendons),tendonFlex:percent(activity),
      muscle:0,bone:percent(.15*Math.max(0,bone)),cushion:percent(.23*(1+adipose)),achilles:8,
      fineRelief:percent(.36*tendons),crestLight:21,tendonLight:24,
      veins:percent(.18*veins),veinRelief:30,veinColor:38,branches:77,
      lightness:9,saturation:-37,rose:4,warmth:percent(.68*warmth),
      tipWarmth:percent(.50*warmth),knuckleWarmth:percent(.22*warmth),soleWarmth:12,
      cuticleWarmth:percent(.21*warmth),nailOcclusion:percent(.42*ao),
      toeOcclusion:percent(.63*ao),toeShadowRange:6.5,
      pigment:percent(.71*pigment),wrinkles:percent(.68*texture),
      roughness:percent(.96*gloss),pressure:percent(.78*pressure),recovery:.64,
      ...Object.fromEntries(toes.map(id=>[id+'JointRelief',percent(.39*texture)])),
      ...target.detail
    }
  }
  return ideal
}
