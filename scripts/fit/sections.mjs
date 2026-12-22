import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {backSection} from '../../src/app/auto-align/drawing-back.js'

const minus=(a,b)=>a.map((v,i)=>v-b[i])
const dot=(a,b)=>a.reduce((sum,v,i)=>sum+v*b[i],0)
const length=a=>Math.hypot(...a)
function perpendicular(a,b){
  const scale=dot(a,b)/dot(b,b)
  return length(a.map((v,i)=>v-scale*b[i]))
}

function profile(points,span,axis){
  if(!Array.isArray(points)||points.length<3)throw Error('Supply at least three ordered points.')
  const dims=points[0]?.length
  if(![2,3].includes(dims)||points.some(p=>!Array.isArray(p)||p.length!==dims||!p.every(Number.isFinite)))
    throw Error('Use finite [x,y] or [x,y,z] points in millimetres.')
  if(axis!==undefined&&(!Number.isInteger(axis)||axis<0||axis>=dims))
    throw Error('depthAxis must index the outward-positive coordinate, starting at 0.')

  const chord=minus(points.at(-1),points[0])
  if(!length(chord))throw Error('Use an open section with distinct endpoints.')
  const arc=[0]
  let maxStepMm=0
  for(let i=1;i<points.length;i++){
    const step=length(minus(points[i],points[i-1]))
    maxStepMm=Math.max(step,maxStepMm)
    arc.push(arc[i-1]+step)
  }
  const lengthMm=arc.at(-1)
  if(!Number.isFinite(lengthMm)||lengthMm<span)throw Error('Each section must cover at least spanMm.')
  const steps=Math.ceil((lengthMm-span)*20/span)
  if(steps>100000)throw Error('Check the input units or increase spanMm.')

  // Interpolate on arc length so mesh density cannot change the physical gauge.
  function sample(s){
    if(s<=0)return points[0]
    if(s>=lengthMm)return points.at(-1)
    let lo=0,hi=arc.length-1
    while(hi-lo>1){
      const mid=Math.floor((lo+hi)/2)
      if(arc[mid]<=s)lo=mid
      else hi=mid
    }
    const t=(s-arc[lo])/(arc[hi]-arc[lo])
    return points[lo].map((v,i)=>v+t*(points[hi][i]-v))
  }
  const half=span/2
  let excursion,turn,valley
  function gauge(s){
    if(s<half||s>lengthMm-half)return
    const left=sample(s-half),pointMm=sample(s),right=sample(s+half)
    const a=minus(pointMm,left),b=minus(right,pointMm)
    if(!length(a)||!length(b))throw Error('A half-span doubles back to its start. Check point order.')
    const deg=Math.atan2(perpendicular(a,b)*length(b),dot(a,b))*180/Math.PI
    if(!Number.isFinite(deg))throw Error('Check section coordinate scale.')
    if(!turn||deg>turn.deg)turn={deg,atMm:s,pointMm}
    if(axis!==undefined){
      const mm=((left[axis]-pointMm[axis])+(right[axis]-pointMm[axis]))/2
      if(!valley||mm>valley.mm)valley={mm,atMm:s,pointMm}
    }
  }
  // Include all slope changes of the three sampling points, then search for
  // angle peaks between them on a regular grid no coarser than span / 20.
  for(let i=0;i<arc.length;i++){
    const s=arc[i],pointMm=points[i],mm=perpendicular(minus(pointMm,points[0]),chord)
    if(!Number.isFinite(mm))throw Error('Check section coordinate scale.')
    if(!excursion||mm>excursion.mm)excursion={mm,atMm:s,pointMm}
    gauge(s-half)
    gauge(s)
    gauge(s+half)
  }
  for(let i=0;i<=steps;i++)gauge(half+(lengthMm-span)*i/(steps||1))
  return {lengthMm,maxStepMm,excursion,turn,...(valley&&{valley})}
}

// Compare corresponding open strips in a common pose, start and direction.
// Peak locations are measured from each strip's start and may differ.
export function measureSection({pointsMm,referenceMm,spanMm=10,depthAxis}){
  if(!Number.isFinite(spanMm)||spanMm<=0)throw Error('spanMm must be finite and positive.')
  const current=profile(pointsMm,spanMm,depthAxis)
  if(referenceMm===undefined)return {spanMm,current}
  const reference=profile(referenceMm,spanMm,depthAxis)
  if(referenceMm[0].length!==pointsMm[0].length)throw Error('Use the same dimensions for both sections.')
  const delta={
    lengthMm:current.lengthMm-reference.lengthMm,
    excursionMm:current.excursion.mm-reference.excursion.mm,
    turnDeg:current.turn.deg-reference.turn.deg
  }
  if(current.valley)delta.valleyMm=current.valley.mm-reference.valley.mm
  return {spanMm,current,reference,delta}
}

// Sample a horizontal strip of the bare, unposed body in metres. Keep the
// posterior envelope (smallest z), with increasing depth facing outwards.
export function measureBackSection({body,positions,xs,y,spanMm,referenceMm}){
  const x=Array.from(xs)
  if(!Number.isFinite(y)||x.length<3||x.some((v,i)=>!Number.isFinite(v)||(i&&v<=x[i-1])))
    throw Error('Supply a row height y and at least three increasing xs in metres.')
  const row=backSection(body,positions,x,y)
  if(!row)throw Error('Incomplete back section. Check the height or narrow the x range.')
  const pointsMm=row.map(({z},i)=>[1000*x[i],-1000*z])
  return {pointsMm,...measureSection({pointsMm,referenceMm,spanMm,depthAxis:1})}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const file=process.argv[2]
    const input=readFileSync(!file||file==='-'?0:file,'utf8')
    console.log(JSON.stringify(measureSection(JSON.parse(input)),null,2))
  }catch(error){
    console.error(error.message)
    process.exitCode=1
  }
}
