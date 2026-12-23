// The mouth picker offered after a photo match: the mouth as the match left
// it, or one of four mouth states, with one click. The match itself keeps the
// expression it detected; nothing here runs unless the picker is opened.
// Pure apart from the injected probes.
import {mouthPoses,biteCandidates,geometryDrift,OPENING,BITE_RAW} from './mouth-poses.js'

export const FAMILIES=[
  {id:'matched',label:'Matched',hint:'from the photo'},
  {id:'closed',label:'Closed'},
  {id:'smile',label:'Upper teeth'},
  {id:'bite',label:'Lip bite'},
  {id:'open',label:'Open'}
]

// The bite probes are ranked without any photo comparison (the user asked
// for a lip bite): most touching columns (an upper incisor meeting the lower
// lip in the depth-tested 3D pass, auto-align/mouth-masks.js), then the least
// geometry drift (mouth-poses.js), then probe order. With no contact
// anywhere, the canonical bite. rows: {name, touching, drift}.
export function rankBite(rows){
  let best=null
  for(const r of rows??[]){
    if(!(r?.touching>0))continue
    if(!best||r.touching>best.touching||r.touching===best.touching&&(r.drift??Infinity)<(best.drift??Infinity))best=r
  }
  return best??rows?.find(r=>r?.name==='bite')??null
}
// Every column with an incisor over the lower lip touches it: no later
// probe can have more contact within the same columns, so probing stops.
export const fullContact=c=>c?.paired>0&&c.touching===c.paired

// The channels a choice owns: the expression channels that part the lips
// (mouth-poses.js OPENING) and the rig's lower-lip bite channels. Everything
// else (smile, brows, gaze, ...) stays as the project has it when clicked.
export const MOUTH_CHANNELS={expression:[...OPENING],raw:Object.keys(BITE_RAW)}
const swap=(current,chosen,keys)=>{
  const out=Object.fromEntries(Object.entries(current??{}).filter(([k])=>!keys.includes(k)))
  for(const k of keys)if(chosen?.[k]!=null)out[k]=chosen[k]
  return out
}
// Writes a choice onto a state: its mouth channels over the state's current
// expression and raw values, and the mouth width fitted with it.
export function applyMouthChoice(s,choice){
  const values=choice.mouthWidth===undefined?s.head.values:{...s.head.values,mouthWidth:choice.mouthWidth}
  s.head={...s.head,expression:swap(s.head.expression,choice.expression,MOUTH_CHANNELS.expression),
    rawExpression:swap(s.head.rawExpression,choice.raw,MOUTH_CHANNELS.raw),...(values?{values}:{})}
  return s
}

const same=(a={},b={},keys)=>{
  for(const k of keys)if((a?.[k]??0)!==(b?.[k]??0))return false
  return true
}
// The option the state's mouth currently shows (its mouth channels and
// width), or null after any other mouth edit. The first match in FAMILIES
// order wins (a detected closed mouth is Matched).
export function currentChoice(s,choices){
  const head=s?.head
  if(!head)return null
  for(const {id} of FAMILIES){
    const c=choices?.find(x=>x?.family===id)
    if(!c)continue
    if(same(head.expression,c.expression,MOUTH_CHANNELS.expression)&&same(head.rawExpression,c.raw,MOUTH_CHANNELS.raw)&&
      (c.mouthWidth===undefined||(head.values?.mouthWidth??0)===c.mouthWidth))return c.family
  }
  return null
}

// What the match hands the picker (match-image/index.js):
//   state: the committed state; start: its mouth width before the width fit;
//   camera: the front face fit's camera; photo: the photo's mouthGeometry;
//   widthTarget: the width fit's target, or null when the match ran none;
//   prepared: choices from an earlier, stopped preparation (kept; one
//   stopped between ready and its thumbnail gets the thumbnail now).
// deps: contact(pose, state) -> {geometry, contact:{paired,touching}};
// width(state, target) -> fitted width or null; thumbnail(state) -> image
// URL; progress(text); ready(choice) as soon as a choice's pose and width
// exist (clickable), shown(choice) once its thumbnail is set.
// Order: Matched, then Lip bite, then the rest as shown. Every probe is on
// `state` at width `start`, the width the match's own width fit started from.
export const ORDER=['matched','bite','closed','smile','open']
export async function prepareChoices(info,deps){
  const {state,start,photo,widthTarget}=info
  const detected=state.head.expression??{}
  const matched={name:'matched',expression:{...detected},raw:{...state.head.rawExpression??{}}}
  const posed=(c,width=start)=>({...state,head:{...state.head,expression:{...c.expression},rawExpression:{...c.raw},
    ...(width===undefined?{}:{values:{...state.head.values,mouthWidth:width}})}})
  // Preview and test contact with the same overrides a click preserves.
  const keepRaw=c=>({...c,raw:swap(matched.raw,c.raw,MOUTH_CHANNELS.raw)})
  const canonical=mouthPoses(detected)
  const out=new Map()
  let n=0
  for(const id of ORDER){
    const done=info.prepared?.find(c=>c?.family===id)
    if(done){
      if(!('thumbnail' in done)){
        done.thumbnail=await deps.thumbnail(posed(done,done.mouthWidth))
        deps.shown?.(done)
      }
      out.set(id,done)
      continue
    }
    await deps.progress?.(`Preparing mouth choices · ${++n} of ${FAMILIES.length}`)
    let pose,mouthWidth=start
    if(id==='matched'){
      // The mouth as the match fitted it, at its committed width.
      pose=matched
      mouthWidth=state.head.values?.mouthWidth
    }else if(id==='bite'){
      // Drift is measured against the matched mouth's own render.
      const base=(await deps.contact(matched,posed(matched)))?.geometry,rows=[]
      for(const c of biteCandidates(detected).map(keepRaw)){
        const r=await deps.contact(c,posed(c))
        const drift=geometryDrift(photo,r?.geometry,base)
        rows.push({...c,touching:r?.contact?.touching??null,drift})
        if(fullContact(r?.contact))break
      }
      pose=rankBite(rows)
    }else pose=keepRaw(canonical[id])
    if(id!=='matched'&&widthTarget>0){
      const fitted=await deps.width(posed(pose),widthTarget)
      if(fitted!=null)mouthWidth=fitted
    }
    const choice={family:id,expression:{...pose.expression},raw:{...pose.raw},mouthWidth}
    out.set(id,choice)
    deps.ready?.(choice)
    choice.thumbnail=await deps.thumbnail(posed(pose,mouthWidth))
    deps.shown?.(choice)
  }
  return FAMILIES.map(f=>out.get(f.id)??null)
}

// One click: ONE undoable commit edit (ctx.edit snapshots the state before
// it; Undo restores that snapshot whole). Returns whether it was written.
export function chooseMouth(ctx,choice){
  if(!choice||ctx.loading)return false
  let written=false
  ctx.edit(s=>{applyMouthChoice(s,choice);written=true},'commit',{panel:true})
  return written
}
