import {clamp} from './transfer.js'

// Closed-loop skin colour step. Pure: the look, the photo's zone colours
// (goal) and the studio render's zone colours (measured) in, the next look
// out. Zone colours are sRGB medians from measure() in transfer.js.
export const hex=rgb=>'#'+rgb.map(x=>Math.round(clamp(x,0,255)).toString(16).padStart(2,'0')).join('')
export const avg=(a,b,t=.5)=>a.map((n,i)=>n*(1-t)+b[i]*t)
export const adjusted=(color,goal,current,gain)=>hex(goal.map((v,i)=>
  parseInt(color.slice(i*2+1,i*2+3),16)+clamp((v-current[i])*gain,-48,48)))

// Sun pigment (forehead, cheekbones, shoulders) for a photo fit. The light
// is not fitted with skin colour, so a cheek darker than the chin in the
// photo is shading and flush as much as pigment; one front photo cannot
// tell them apart. Keep the control's own default instead of guessing a tan.
export const PHOTO_SUN=0

// The base tone is matched on the lit skin of the photo, picked per photo by
// luminance: of the forehead, cheek, nose bridge, chin and jaw zones, the
// 2nd and 3rd brightest. The brightest is often a specular highlight (a
// bluish nose bridge); the darkest are shadow (the jaw under a tilted head,
// a hand under the chin). The old fixed chin/jaw mix (.35/.65) followed the
// jaw into shadow: a fair face resting on her hand rendered dark brown, and
// the judged faces rendered darker than the photo on median.
export const TONE_ZONES=['forehead','cheek','bridge','chin','jaw']
const luma=([r,g,b])=>.2126*r+.7152*g+.0722*b
export function litZones(goal,measured=goal){
  const ranked=TONE_ZONES.filter(k=>goal[k]&&measured[k]).sort((a,b)=>luma(goal[b])-luma(goal[a]))
  return ranked.length>=3?ranked.slice(1,3):ranked.slice(0,2)
}
// Zone keys are chosen on the photo (goal) and read the same on the render.
export const baseTone=(zones,keys=litZones(zones))=>avg(zones[keys[0]],zones[keys.at(-1)],keys.length>1?.5:0)

export function refineSkin(look,goal,m,gain){
  const set=(v,delta)=>Math.round(clamp(v+gain*delta,0,100))
  const keys=litZones(goal,m)
  return {...look,skin:adjusted(look.skin,baseTone(goal,keys),baseTone(m,keys),.96*gain),
    skinFlush:set(look.skinFlush,((m.cheek[1]-m.cheek[0])-(goal.cheek[1]-goal.cheek[0]))*1.35),
    skinEye:set(look.skinEye,((m.under[1]-m.cheek[1])-(goal.under[1]-goal.cheek[1]))*2),
    ...(look.lipMap?{}:{lipColor:adjusted(look.lipColor,goal.lip,m.lip,1.48*gain)})}
}
