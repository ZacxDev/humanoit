import {clamp} from './transfer.js'

// Closed-loop skin colour step. Pure: the look, the photo's zone colours
// (goal) and the studio render's zone colours (measured) in, the next look
// out. Zone colours are sRGB medians from measure() in transfer.js.
export const hex=rgb=>'#'+rgb.map(x=>Math.round(clamp(x,0,255)).toString(16).padStart(2,'0')).join('')
export const avg=(a,b,t=.5)=>a.map((n,i)=>n*(1-t)+b[i]*t)
export const adjusted=(color,goal,current,gain)=>hex(goal.map((v,i)=>
  parseInt(color.slice(i*2+1,i*2+3),16)+clamp((v-current[i])*gain,-48,48)))

export function refineSkin(look,goal,m,gain){
  const target=avg(avg(goal.chin,goal.jaw,.65),goal.cheek,.45),current=avg(avg(m.chin,m.jaw,.65),m.cheek,.45)
  const offset=(m.cheek[1]-current[1])-(goal.cheek[1]-target[1])
  const set=(v,delta)=>Math.round(clamp(v+gain*delta,0,100))
  return {...look,skin:adjusted(look.skin,target,current,.96*gain),
    skinSun:set(look.skinSun,offset*3.5),
    skinFlush:set(look.skinFlush,((m.cheek[1]-m.cheek[0])-(goal.cheek[1]-goal.cheek[0]))*1.35),
    skinEye:set(look.skinEye,((m.under[1]-m.cheek[1])-(goal.under[1]-goal.cheek[1]))*2),
    ...(look.lipMap?{}:{lipColor:adjusted(look.lipColor,goal.lip,m.lip,1.48*gain)})}
}
