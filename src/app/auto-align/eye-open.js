// Eye opening as the face detector sees it: lid gap over corner span, both
// eyes averaged (MediaPipe 159/145 over 33/133 and 386/374 over 263/362).
// Comparing a render of the model against the photo with the same detector
// avoids the offset between the rig's lid vertices and the visible lid line
// (lashes, lid shading). Pure.
const pairs=[[33,133,159,145],[263,362,386,374]]
export function eyeOpening(points){
  if(!points)return null
  const d=(a,b)=>Math.hypot(points[a].x-points[b].x,points[a].y-points[b].y)
  const values=[]
  for(const [a,b,t,l] of pairs){
    if([a,b,t,l].some(i=>!points[i]))return null
    const w=d(a,b)
    if(!(w>0))return null
    values.push(d(t,l)/w)
  }
  return +((values[0]+values[1])/2).toFixed(4)
}

// Mouth corner span over outer eye span (61-291 over 33-263).
export function mouthSpan(points){
  if(![61,291,33,263].every(i=>points?.[i]))return null
  const d=(a,b)=>Math.hypot(points[a].x-points[b].x,points[a].y-points[b].y)
  return +(d(61,291)/d(33,263)).toFixed(4)
}

// The rig's smile also raises the cheeks, and a MediaPipe smile score maps to
// a stronger rig smile than the photo shows: the render's eyes close and its
// mouth widens. Choose the smile scale whose render matches the photo on both,
// measured by the same detector. measure(scale) -> {open, mouth} | null.
export const SMILE_SCALES=[1,.75,.5,.25],SCALE_GAIN=.02
export async function chooseSmileScale(target,measure){
  if(!(target?.open>0)||!(target?.mouth>0))return null
  const error=m=>Math.abs(m.open-target.open)/target.open+Math.abs(m.mouth-target.mouth)/target.mouth
  const tried=[]
  for(const scale of SMILE_SCALES){
    const m=await measure(scale)
    if(m?.open>0&&m?.mouth>0)tried.push({scale,...m,error:error(m)})
  }
  const base=tried.find(t=>t.scale===1)
  if(!base)return null
  const best=tried.reduce((a,b)=>b.error<a.error?b:a)
  if(best.scale===1||best.error>base.error-SCALE_GAIN)return null
  return {scale:best.scale,before:{open:base.open,mouth:base.mouth},after:{open:best.open,mouth:best.mouth},target}
}
