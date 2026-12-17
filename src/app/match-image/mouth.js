// Mouth width from a smiling photo. The face shape fit drops the lip corners
// when the mouth is posed (expression.js mouthWeight), so nothing fits the
// width. Compare like with like instead: the photo's corner-to-corner width
// over its outer-eye width against the same ratio on the rig with the
// photo's expression applied, and search the mouthWidth slider within a
// conservative range. Pure: `evaluate(state)` returns model positions.

export const MOUTH_RANGE=20,MOUTH_STEP=2
// Rig vertices paired with MediaPipe 291/61 (lip corners) and 263/33 (outer
// eye corners) in auto-align/features.js; the right side is the mirror.
export const CORNER=6135,EYE_OUTER=3896

export function photoMouthRatio(points){
  const p=i=>points[i]
  if(![61,291,33,263].every(i=>p(i)))return null
  return Math.hypot(p(61).x-p(291).x,p(61).y-p(291).y)/Math.hypot(p(33).x-p(263).x,p(33).y-p(263).y)
}

export function modelMouthRatio(positions,mirror){
  const x=i=>positions[3*i],y=i=>positions[3*i+1]
  const w=(a,b)=>Math.hypot(x(a)-x(b),y(a)-y(b))
  return w(CORNER,mirror(CORNER))/w(EYE_OUTER,mirror(EYE_OUTER))
}

export function fitMouthWidth(state,target,evaluate,mirror){
  if(!(target>0)||!state.head)return null
  const start=state.head.values?.mouthWidth??0
  const at=v=>modelMouthRatio(evaluate({...state,head:{...state.head,values:{...state.head.values,mouthWidth:v}}}),mirror)
  const before=at(start)
  let best={value:start,ratio:before}
  for(let v=Math.max(-100,start-MOUTH_RANGE);v<=Math.min(100,start+MOUTH_RANGE);v+=MOUTH_STEP){
    const ratio=at(v)
    if(Math.abs(ratio-target)<Math.abs(best.ratio-target)-1e-6)best={value:v,ratio}
  }
  return {value:best.value,start,before:+before.toFixed(3),after:+best.ratio.toFixed(3),target:+target.toFixed(3)}
}
