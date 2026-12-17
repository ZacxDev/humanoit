// Mouth width, matched as the face detector sees it. The face shape fit drops
// the lip corners when the mouth is posed (expression.js mouthWeight), so it
// does not size the mouth. This compares the photo's corner span (MediaPipe
// 61-291 over the outer eye corners 33-263) with the SAME span read by the
// same detector off a render of the rig, after the appearance step:
// - The rig vertices the fit used to compare (6135 and 3896, the face fit's
//   pairs for 291 and 263) are not where the detector puts the corners on a
//   render of that mesh. Measured on four eval faces, the vertex ratio read
//   0.013 to 0.05 below the detector's, so fitting it to the photo widened the
//   mouth until MOUTH_RANGE stopped it (17 of 22 eval faces at +20).
// - The matched look (lip colour and corners, skin) moves where the detector
//   puts the corners: by -2.7 % and +2.5 % of the span on two eval faces. A
//   render before the appearance step can call for the wrong direction.
// Pure: measure(value) renders the rig at mouthWidth `value` and returns the
// detector's span ratio, or null.

// MOUTH_RANGE: slider units either way from the shape fit's value. 40 is the
// smallest step up from the old 20 that covers the median fit-off gap
// (~2.4 % of the span at ~0.0007 span per unit); chosen by a rule written
// before the eval runs (40 only if it beat 20 on mouth error and on faces left
// at the bound): on the 23 eval faces median |error| 1.42 % at 20, 0.90 % at
// 40; at the bound 14 and 6 of 23.
export const MOUTH_RANGE=40,MOUTH_STEP=2

export function photoMouthRatio(points){
  const p=i=>points[i]
  if(![61,291,33,263].every(i=>p(i)))return null
  return Math.hypot(p(61).x-p(291).x,p(61).y-p(291).y)/Math.hypot(p(33).x-p(263).x,p(33).y-p(263).y)
}

// Reads the span at the start and at both range ends, fits a straight line
// (measured on renders of 4 eval faces: monotone in the slider over 60 units,
// local slopes within ±35 % of the mean), moves to the value on the
// MOUTH_STEP grid where the line meets the target, and keeps it only if a read
// there is closer to the target than the start.
export async function chooseMouthWidth(target,start,measure){
  if(!(target>0))return null
  const lo=Math.max(-100,start-MOUTH_RANGE),hi=Math.min(100,start+MOUTH_RANGE)
  const reads=[]
  for(const v of new Set([start,lo,hi])){
    const ratio=await measure(v)
    if(ratio>0)reads.push([v,ratio])
  }
  const base=reads.find(([v])=>v===start)
  if(!base||reads.length<2)return null
  const n=reads.length,mx=reads.reduce((s,[v])=>s+v,0)/n,my=reads.reduce((s,[,r])=>s+r,0)/n
  const slope=reads.reduce((s,[v,r])=>s+(v-mx)*(r-my),0)/reads.reduce((s,[v])=>s+(v-mx)**2,0)
  if(!(slope>0))return null
  const raw=mx+(target-my)/slope
  const value=Math.max(lo,Math.min(hi,start+MOUTH_STEP*Math.round((raw-start)/MOUTH_STEP)))
  const after=reads.find(([v])=>v===value)?.[1]??await measure(value)
  if(!(after>0)||Math.abs(after-target)>=Math.abs(base[1]-target))return null
  return {value,start,before:+base[1].toFixed(4),after:+after.toFixed(4),target:+target.toFixed(4)}
}
