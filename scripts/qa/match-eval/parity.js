// Same bilateral and midline correspondences as auto-align/features.js.
// The jaw proxy (136/365) is distinct from the gate's 172/397.
export function landmarks(mirror){
  const ids={6:2935,2:17148,0:2909,13:2905,17:2879,152:2977}
  for(const [v,l,r] of [[3896,263,33],[4050,386,159],[7636,374,145],[11424,358,129],
    [6135,291,61],[9921,454,234],[5339,365,136]]){
    ids[l]=v
    ids[r]=mirror(v)
  }
  return ids
}
const pairs={outerEyes:[33,263],faceWidth:[234,454],jawProxy:[136,365],nasionChin:[6,152],
  chinHeight:[17,152],noseBridgeBase:[6,2],noseWidth:[129,358],mouthWidth:[61,291],
  upperLip:[0,13],leftLid:[386,374],rightLid:[159,145]}

export function spans(points,retry=false){
  const out={}
  for(const [name,[i,j]] of Object.entries(pairs)){
    const a=points[i],b=points[j]
    const key=retry&&name==='leftLid'?'rightLid':retry&&name==='rightLid'?'leftLid':name
    out[key]=a&&b?Math.hypot(a.x-b.x,a.y-b.y,(a.z??0)-(b.z??0)):null
  }
  return out
}

export function detectorSpans(face){
  if(!face?.points)return null
  return spans(face.points.map(p=>p&&{x:p.x*face.photo.height,y:p.y*face.photo.height}),face.retry)
}

// C tests only the frozen look. D makes the same intervention before
// downstream solvers. Pick a direction with at least 25 units of travel.
export function tint(value=0){return value>0?value-25:value+25}
