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
