// Photo match: fit the nose by asking a vision model to compare the photo
// with a render of the character from the photo's own camera (see
// nose-verdict.js for the question, nose-steps.js for the answer → slider
// table). The face detector's nostril-wing points cannot do this: they track
// the rig's nose width only ~0.15× and the smile ~1.5×, and on some faces sit
// on the cheeks. Pure, except for the injected `ask` and `render`.
import {sliders,adjusted} from '../../precision/solve/parameters.js'
import {ATTRIBUTES,ordinal} from './nose-verdict.js'
import {NOSE_STEPS,MUCH,MAX_TRAVEL} from './nose-steps.js'

export const CROP=256
// Crop side in inner-canthus spans (MediaPipe 133-362): wide enough to show
// both inner eye corners (the scale reference) and the whole nose.
export const CROP_SPAN=2.4
export const MAX_ROUNDS=3
// Stops that mean the comparison never worked (toast: "Nose not fitted (…)").
export const NOSE_FAILURES=['render not readable','unreadable reply','Gemini request failed']
// Hard cap on comparison requests per drop, independent of MAX_ROUNDS.
export const MAX_CALLS_PER_DROP=3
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

// One round: verdict → slider moves. `memory[attribute]` carries the last
// direction and the step scale (halved when the direction flips). An
// attribute that reads "same" or low confidence is done.
export function noseMoves(verdict,memory={}){
  const moves={},next={}
  for(const attribute of ATTRIBUTES){
    const table=NOSE_STEPS[attribute]
    if(!table)continue
    const prev=memory[attribute]??{scale:1,last:0,done:false}
    if(prev.done){next[attribute]=prev;continue}
    const {verdict:word,confidence}=verdict[attribute]
    const o=ordinal(attribute,word)
    if(confidence==='low'||o===0){next[attribute]={...prev,done:true};continue}
    const sign=Math.sign(o)
    const scale=prev.last&&sign!==prev.last?prev.scale/2:prev.scale
    // The measure must change by target (× MUCH) canthal spans; slope is
    // that measure's change per slider unit, signed.
    const delta=Math.round(sign*table.target*(Math.abs(o)===2?MUCH:1)*scale/table.slope)
    if(!delta){next[attribute]={...prev,done:true};continue}
    moves[table.key]=(moves[table.key]??0)+delta
    next[attribute]={scale,last:sign,done:false}
  }
  return {moves,memory:next}
}

// A slider's current value: sliders() bounds travel to [-100-v, 100-v].
function sliderValue(head,key){
  const p=sliders(head).find(q=>q.key===key)
  return p?-100-p.lo:0
}

// Apply slider travel (keys from NOSE_STEPS) to a state's head, as the
// inspectors do; each key's total travel stays within ±MAX_TRAVEL.
export function applyNose(state,deltas){
  const params=sliders(state.head),list=[],values=[]
  for(const [key,d] of Object.entries(deltas)){
    const p=params.find(q=>q.key===key)
    if(p&&d){list.push(p);values.push(Math.max(p.lo,Math.min(p.hi,d)))}
  }
  return list.length?{...state,head:adjusted(state.head,list,values)}:state
}

// Render → ask → move, at most MAX_ROUNDS rounds and MAX_CALLS_PER_DROP
// requests. ask(photo,render) → {verdict|null, cached}; render(state) → crop
// or null. Returns the total travel per slider and a per-round record.
export async function fitNose({state,photo,render,ask,rounds=MAX_ROUNDS,maxCalls=MAX_CALLS_PER_DROP}){
  let memory={},current=state,requests=0,calls=0,cacheHits=0,stop='rounds'
  const total={},log=[]
  for(let round=0;round<rounds;round++){
    if(requests>=maxCalls){stop='call cap';break}
    const shot=await render(current)
    if(!shot){stop='render not readable';break}
    requests++
    let reply
    try{reply=await ask(photo,shot)}
    catch(e){
      if(e?.name==='AbortError')throw e
      calls++;stop='Gemini request failed';break
    }
    if(reply?.cached)cacheHits++
    else calls++
    if(!reply?.verdict){stop='unreadable reply';break}
    const step=noseMoves(reply.verdict,memory)
    memory=step.memory
    log.push({verdict:reply.verdict,cached:!!reply.cached,moves:step.moves})
    const keys=Object.keys(step.moves)
    if(!keys.length){stop=round?'matched':'same';break}
    for(const k of keys){
      const t=Math.max(-MAX_TRAVEL,Math.min(MAX_TRAVEL,(total[k]??0)+step.moves[k]))
      step.moves[k]=t-(total[k]??0)
      total[k]=t
    }
    current=applyNose(current,step.moves)
  }
  // Report the travel that landed: a slider stops at ±100 (e.g. a broad nose
  // already at +55 can only gain 45), and the edit replays exactly this.
  const deltas={}
  for(const k of Object.keys(total)){
    const d=Math.round(sliderValue(current.head,k)-sliderValue(state.head,k))
    if(d)deltas[k]=d
  }
  return {state:current,deltas,rounds:log,calls,cacheHits,requests,stop}
}
