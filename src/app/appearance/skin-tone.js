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

// The base tone is matched on the lit lower face (chin and jaw). The cheek
// only sets the flush (its red against green), never the base or the sun:
// read as albedo, a side-lit, flushed cheek gave a darker, tanner face.
export const baseTone=zones=>avg(zones.chin,zones.jaw,.65)

export function refineSkin(look,goal,m,gain){
  const set=(v,delta)=>Math.round(clamp(v+gain*delta,0,100))
  return {...look,skin:adjusted(look.skin,baseTone(goal),baseTone(m),.96*gain),
    skinFlush:set(look.skinFlush,((m.cheek[1]-m.cheek[0])-(goal.cheek[1]-goal.cheek[0]))*1.35),
    skinEye:set(look.skinEye,((m.under[1]-m.cheek[1])-(goal.under[1]-goal.cheek[1]))*2),
    ...(look.lipMap?{}:{lipColor:adjusted(look.lipColor,goal.lip,m.lip,1.48*gain)})}
}
