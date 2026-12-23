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

// In subject order, just like corners(). Use the same aperture as the trace.
export function apertures(face){
  const p=face?.points
  const d=(i,j)=>p?.[i]&&p[j]?Math.hypot(p[i].x-p[j].x,p[i].y-p[j].y):NaN
  const eyes=[d(386,374)/d(263,362),d(159,145)/d(33,133)]
  if(eyes.every(Number.isFinite))return face.retry?eyes.reverse():eyes
}

const round=v=>+v.toFixed(2)
function bounded(values,mild,smile){
  const up=values.map(v=>Math.max(0,v))
  // Project both sides together so saturation cannot erase a mild tilt.
  if(mild)return up.map(v=>round(v/Math.max(1,2*Math.max(...up))))
  if(smile<=.75)return up.map(v=>round(Math.min(1,v)))
  // Full pull with bilateral .75 lift can pinch even without triangle
  // inversion. Keep unilateral reach but limit total tension.
  const pair=up.map(v=>Math.min(.75,v))
  const excess=pair[0]+pair[1]-1.25
  return excess>0?pair.map(v=>Math.floor((v-excess/2)*100+1e-8)/100):pair.map(round)
}

function eyeErrors(target,read){
  if(!target.eyes)return [Math.abs(read.open-target.open)]
  return target.eyes.map((v,i)=>Math.abs(read.eyes?.[i]-v))
}

// The seven stock meshes move about .12 spans per unit of corner-up.
export async function chooseLift(target,smile,measure){
  const seen=new Set()
  let lift=[0,0],best=null,eyeError
  for(let i=0;i<3;i++){
    if(seen.has(lift.join()))break
    seen.add(lift.join())
    const read=await measure(lift)
    if(!(read?.open>0)||!Number.isFinite(read.left)||!Number.isFinite(read.right))break
    const eyes=eyeErrors(target,read)
    if(!eyes.every(Number.isFinite))break
    eyeError??=eyes
    if(eyes.some((v,j)=>v>eyeError[j]+.01)){
      lift=lift.map(v=>round(v/2))
      continue
    }
    const delta=[target.left-read.left,target.right-read.right]
    const error=Math.abs(delta[0])+Math.abs(delta[1])
    if(!best||error<best.error)best={lift,error,read}
    lift=bounded(lift.map((v,j)=>v+delta[j]/.12),target.mild,smile)
  }
  return best
}

// Approximate span authority of the later width fit (40 × .0007).
const excess=(target,r)=>Math.max(0,r.mouth-target.mouth-.028)
export async function chooseSmile(target,smile,measure){
  let initial
  async function family(scale){
    const pull=round(smile*scale)
    const result=await chooseLift(target,pull,async lift=>{
      const read=await measure(lift,pull,scale)
      initial??=read
      return read
    })
    return result&&{...result,scale,pull}
  }
  const full=await family(1)
  if(!full||!smile||!target.eyes||!(target.mouth>0)||!excess(target,initial)||
    !initial.eyes.every((v,i)=>v<target.eyes[i]))return full
  const alt=await family(.75)
  const before=eyeErrors(target,initial)
  if(!alt||eyeErrors(target,alt.read).some((v,i)=>v>before[i]+.01))return full
  const score=r=>r.error+excess(target,r.read)+eyeErrors(target,r.read).reduce((a,b)=>a+b)/2
  return score(alt)<score(full)?alt:full
}
