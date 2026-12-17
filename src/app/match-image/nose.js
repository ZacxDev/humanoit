// Photo match: fit the nose by FORCED CHOICE among candidate renders (see
// nose-choice.js). For each attribute, render K candidates from the photo's
// own camera that differ only in that attribute's slider, and ask which is
// closest to the photo. Ask twice with different candidate orders and keep
// the answer only when both picks agree within one candidate. The face
// detector's nostril-wing points cannot do this (they track the rig's nose
// width ~0.15× and the smile ~1.5×), and a pairwise "is the photo wider?"
// question was biased by the photo-vs-render look (it widened 8 of 8 test
// noses). Pure, except for the injected `choose` and `render`.
import {sliders,adjusted} from '../../precision/solve/parameters.js'
import {LETTERS} from './nose-choice.js'
import {NOSE_STEPS} from './nose-steps.js'

export const CROP=256
// Crop side in inner-canthus spans (MediaPipe 133-362): wide enough to show
// both inner eye corners (the scale reference) and the whole nose.
export const CROP_SPAN=2.4
// Attributes in priority order; each costs two requests (two orders).
export const ORDER=['width','tipSize','length','bridge','tipUpturn']
// What a drop fits. Tip size is off: in a render-vs-render check the model
// found the exact candidate 1 time in 5 (its candidates barely differ at
// 256 px), against 5/5 for width and 4/5 for length. It stays callable.
export const PRODUCT_ATTRIBUTES=['width','length']
export const K=5,REFINE_K=3
// Candidate spacing in steps of nose-steps.js (one step ≈ 5 % of the
// feature): 5 candidates 2 steps apart span ±4 steps, e.g. ±92 noseWidth
// units, most of the slider's -100…100 range around the current value.
export const SPACING_STEPS=2
// Hard cap on requests per drop: the product attributes, twice each.
// Other attributes and refinement only run when a caller raises it.
export const MAX_CALLS_PER_DROP=4
// Stops that mean the comparison never worked (toast: "Nose not fitted (…)").
export const NOSE_FAILURES=['render not readable','request failed']
// Turned faces. The render matches the photo's yaw only partly: on 16
// public test faces the render's detected yaw fell short of the photo's by
// about 0.3×|yaw| (median 1.0°, max 5.2° at 11°). On the rig, the projected
// nose width changes 0.33 %/° at 11°, 0.45 %/° at 15° and 0.57 %/° at 19°.
// Up to 15° that residual moves the width < 2.5 %, half of one step
// (nose-steps.js), so a turned head is not read as a wider or narrower nose.
export const NOSE_YAW_LIMIT=15
// The crop maps the inner-canthus span to CROP/CROP_SPAN ≈ 107 px. Below
// 54 px in the photo that is more than 2× upsampling: too soft to judge.
export const MIN_CANTH_PX=54

const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y)

// Square crop box in source pixels for detect()-frame points (image heights
// about the centre, y up) of an image `heightPx` tall with aspect `ratio`.
// Centred between the nasion (168) and the subnasale (2).
export function noseBox(points,ratio,heightPx){
  if(![133,362,168,2].every(i=>points?.[i]))return null
  const canth=dist(points[133],points[362])
  if(!(canth>0))return null
  const cx=(points[168].x+points[2].x)/2,cy=(points[168].y+points[2].y)/2
  const side=CROP_SPAN*canth*heightPx
  return {x:(cx+ratio/2)*heightPx-side/2,y:(.5-cy)*heightPx-side/2,side,canthPx:canth*heightPx}
}

// Reasons not to fit, in toast words; null when the nose can be compared.
// `face` is the detection, `turn` the classified yaw in degrees, `canthPx`
// the photo's inner-canthus span in its own pixels.
export function noseGate({face,yaw,canthPx}){
  if(!face?.points)return 'no face'
  if(face.crop)return 'face too small'
  if(yaw==null||Math.abs(yaw)>NOSE_YAW_LIMIT)return 'side view'
  if(!(canthPx>=MIN_CANTH_PX))return 'face too small'
  return null
}

// RGBA in place → grayscale with a 2-98 % luminance stretch, so the model
// compares shape and shading, not skin colour or exposure.
export function grayStretch(data){
  const n=data.length/4,lum=new Float32Array(n),hist=new Uint32Array(256)
  for(let i=0;i<n;i++){
    const v=.2126*data[4*i]+.7152*data[4*i+1]+.0722*data[4*i+2]
    lum[i]=v;hist[Math.min(255,Math.round(v))]++
  }
  const at=f=>{let c=0;for(let v=0;v<256;v++){c+=hist[v];if(c>=f*n)return v}return 255}
  const lo=at(.02),hi=Math.max(at(.98),lo+1)
  for(let i=0;i<n;i++){
    const v=Math.max(0,Math.min(255,Math.round((lum[i]-lo)*255/(hi-lo))))
    data[4*i]=data[4*i+1]=data[4*i+2]=v;data[4*i+3]=255
  }
  return data
}

// A slider's current value: sliders() bounds travel to [-100-v, 100-v].
export function sliderValue(head,key){
  const p=sliders(head).find(q=>q.key===key)
  return p?-100-p.lo:0
}

// Apply slider travel (keys from NOSE_STEPS) to a state's head, as the
// inspectors do; the inspectors' -100…100 bounds hold.
export function applyNose(state,deltas){
  const params=sliders(state.head),list=[],values=[]
  for(const [key,d] of Object.entries(deltas)){
    const p=params.find(q=>q.key===key)
    if(p&&d){list.push(p);values.push(Math.max(p.lo,Math.min(p.hi,d)))}
  }
  return list.length?{...state,head:adjusted(state.head,list,values)}:state
}

// One step in slider units for an attribute (nose-steps.js): e.g. width 23.
export const stepUnits=attribute=>Math.round(NOSE_STEPS[attribute].target/NOSE_STEPS[attribute].slope)

// `count` evenly spaced slider values around `current`, `spacing` apart,
// shifted (not squeezed) to stay within -100…100.
export function candidateValues(current,spacing,count=K){
  spacing=Math.min(spacing,200/(count-1))
  let values=Array.from({length:count},(_,i)=>current+(i-(count-1)/2)*spacing)
  const shift=Math.max(0,-100-values[0])-Math.max(0,values[count-1]-100)
  return values.map(v=>Math.round(v+shift))
}

// A random order of `count` candidates: order[position] = candidate index.
export function shuffled(count,random=Math.random){
  const order=[...Array(count).keys()]
  for(let i=count-1;i>0;i--){const j=Math.floor(random()*(i+1));[order[i],order[j]]=[order[j],order[i]]}
  return order
}
// A second order in which every position shows a candidate at least
// `apart` indices from the first order's (2 for 5 candidates; 3 candidates
// only allow 1, a plain derangement). A model that always answers the same
// letter then picks two candidates >= 2 apart, which agree() rejects.
export function rearranged(order,random=Math.random,apart=order.length>=5?2:1){
  const ok=next=>next.every((c,i)=>Math.abs(c-order[i])>=apart)
  for(let t=0;t<200;t++){
    const next=shuffled(order.length,random)
    if(ok(next))return next
  }
  // Deterministic fallback: index j -> (j+apart) mod n moves every index by
  // at least `apart` (n=5: 2 or 3; n=3: 1 or 2).
  return order.map(c=>(c+apart)%order.length)
}

// Two picks (candidate indices, confidences) → the accepted slider value or
// why not. Both must be sure and agree within one candidate; adjacent picks
// meet halfway.
export function agree(values,[a,b]){
  if(!a||!b)return {skipped:'unreadable reply'}
  if(a.confidence==='low'||b.confidence==='low')return {skipped:'unsure'}
  if(Math.abs(a.index-b.index)>1)return {skipped:'picks disagree'}
  return {value:Math.round((values[a.index]+values[b.index])/2)}
}

// For each attribute in ORDER: render K candidates around the current value,
// ask twice in two orders, accept on agreement, apply, go on (later
// attributes see earlier results). `refine` adds a round of REFINE_K
// candidates at half spacing around an accepted value. Requests never exceed
// maxCalls. choose(attribute,photo,crops) → {choice,confidence,cached,cost};
// render(state,key,values) → crops (same box for all) or null.
export async function fitNoseChoice({state,photo,render,choose,random=Math.random,attributes=PRODUCT_ATTRIBUTES,maxCalls=MAX_CALLS_PER_DROP,refine=false}){
  let current=state,requests=0,calls=0,cacheHits=0,stop='done',cost=0
  const log=[]
  async function round(attribute,key,values){
    const crops=await render(current,key,values)
    if(!crops)return {failed:'render not readable'}
    const first=shuffled(values.length,random),orders=[first,rearranged(first,random)]
    const picks=[]
    for(const order of orders){
      requests++
      let reply
      try{reply=await choose(attribute,photo,order.map(i=>crops[i]))}
      catch(e){
        if(e?.name==='AbortError')throw e
        calls++
        return {failed:'request failed'}
      }
      if(reply?.cached)cacheHits++
      else{calls++;cost+=reply?.cost??0}
      const position=LETTERS.indexOf(reply?.choice)
      picks.push(position<0?null:{choice:reply.choice,confidence:reply.confidence,index:order[position],cached:!!reply?.cached,cost:reply?.cost??null})
    }
    return {orders,picks,...agree(values,picks)}
  }
  for(const attribute of attributes){
    const table=NOSE_STEPS[attribute]
    if(!table)continue
    if(requests+2>maxCalls){stop='call cap';break}
    const key=table.key,start=sliderValue(current.head,key),unit=stepUnits(attribute)
    const values=candidateValues(start,SPACING_STEPS*unit,K)
    let r=await round(attribute,key,values)
    const entry={attribute,key,start,values,orders:r.orders,picks:r.picks,value:r.value??null,skipped:r.skipped??r.failed??null}
    log.push(entry)
    if(r.failed){stop=r.failed;break}
    if(r.value==null)continue
    if(refine&&requests+2<=maxCalls){
      const near=candidateValues(r.value,SPACING_STEPS*unit/2,REFINE_K)
      const f=await round(attribute,key,near)
      entry.refined={values:near,orders:f.orders,picks:f.picks,value:f.value??null,skipped:f.skipped??f.failed??null}
      if(f.failed){current=applyNose(current,{[key]:r.value-start});stop=f.failed;break}
      if(f.value!=null)r=f
    }
    entry.value=r.value
    current=applyNose(current,{[key]:r.value-start})
  }
  // Report the travel that landed: a slider stops at ±100, and the edit
  // replays exactly this.
  const deltas={}
  for(const {key} of log){
    const d=Math.round(sliderValue(current.head,key)-sliderValue(state.head,key))
    if(d)deltas[key]=d
  }
  return {state:current,deltas,attributes:log,calls,cacheHits,requests,cost,stop}
}
