import {blendshapesOf,expressionFromBlendshapes} from './expression.js'

// Signed elevation in mouth spans, in the outer-eye frame. A retry
// unmirrors coordinates but leaves the detector's indices interchanged.
export function corners(face){
  const p=face?.points
  if(![33,263,61,291,13,14].every(i=>Number.isFinite(p?.[i]?.x)&&Number.isFinite(p[i].y)&&(p[i].confidence??1)>0))return null
  const [a,b,l,r]=face.retry?[263,33,61,291]:[33,263,291,61]
  const dx=p[b].x-p[a].x,dy=p[b].y-p[a].y
  const dist=(i,j)=>Math.hypot(p[i].x-p[j].x,p[i].y-p[j].y)
  const width=dist(l,r),area=width*dist(a,b)
  if(!(area>0))return null
  const x=(p[13].x+p[14].x)/2,y=(p[13].y+p[14].y)/2
  const up=i=>(dx*(p[i].y-y)-dy*(p[i].x-x))/area
  return {left:up(l),right:up(r),gap:dist(13,14)/width}
}

export function smileTarget(face){
  const c=corners(face),e=expressionFromBlendshapes(blendshapesOf(face))
  if(!c||!e)return
  const {left,right,gap}=c
  // With no detected smile require a narrow seam and positive evidence
  // on BOTH sides. Do not reinterpret other mouth expressions as smiles.
  if(!e.smile&&(gap>.02||Math.min(left,right)<.02||e.frown||e.purse||e.funnel||e.jawOpen||e.stretch))return
  return {left,right,mild:!e.smile}
}

// The seven stock meshes move about .12 spans per unit of corner-up.
// At full pull + full lift the lateral lip triangles fold. Stay on the
// tested lower edge of that grid and halve the range for inferred smiles.
export async function chooseLift(target,smile,measure){
  const cap=target.mild ? .5 : smile>.75 ? .75 : 1
  const seen=new Set()
  let lift=[0,0],best=null,eyeError
  for(let i=0;i<3;i++){
    if(seen.has(lift.join()))break
    seen.add(lift.join())
    const read=await measure(lift)
    if(!(read?.open>0)||!Number.isFinite(read.left)||!Number.isFinite(read.right))break
    const eye=Math.abs(read.open-target.open)
    eyeError??=eye
    const delta=[target.left-read.left,target.right-read.right]
    const error=Math.abs(delta[0])+Math.abs(delta[1])
    if(eye<=eyeError+.01&&(!best||error<best.error))best={lift,error,read}
    lift=lift.map((v,j)=>+Math.min(cap,Math.max(0,v+delta[j]/.12)).toFixed(2))
  }
  return best
}
