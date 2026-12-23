// The mouth picker offered after a photo match: the mouth as the match left
// it, or one of four mouth states, with one click. The match itself keeps the
// expression it detected; nothing here runs unless the picker is opened.
// Pure apart from the injected probes.
import {mouthPoses,biteCandidates,geometryDrift} from './mouth-poses.js'

export const FAMILIES=[
  {id:'matched',label:'Matched',hint:'from the photo'},
  {id:'closed',label:'Closed'},
  {id:'smile',label:'Smile',hint:'upper teeth'},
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

// Writes a choice onto a state: the pose, the mouth width fitted with it,
// and which option it was (head.mouthChoice, saved with the project).
export function applyMouthChoice(s,choice){
  const values=choice.mouthWidth===undefined?s.head.values:{...s.head.values,mouthWidth:choice.mouthWidth}
  s.head={...s.head,expression:{...choice.expression},rawExpression:{...choice.raw},
    ...(values?{values}:{}),mouthChoice:choice.family}
  return s
}

const same=(a={},b={})=>{
  const keys=new Set([...Object.keys(a??{}),...Object.keys(b??{})])
  for(const k of keys)if((a?.[k]??0)!==(b?.[k]??0))return false
  return true
}
// The option the state's mouth currently shows, or null after any other edit.
// The first match in FAMILIES order wins (a detected closed mouth is Matched).
export function currentChoice(s,choices){
  const head=s?.head
  if(!head)return null
  for(const {id} of FAMILIES){
    const c=choices?.find(x=>x?.family===id)
    if(!c)continue
    if(same(head.expression,c.expression)&&same(head.rawExpression,c.raw)&&
      (c.mouthWidth===undefined||(head.values?.mouthWidth??0)===c.mouthWidth))return c.family
  }
  return null
}

// What the match hands the picker (match-image/index.js):
//   state: the committed state; start: its mouth width before the width fit;
//   camera: the front face fit's camera; photo: the photo's mouthGeometry;
//   widthTarget: the width fit's target, or null when the match ran none;
//   skip: families already prepared.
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
  const canonical=mouthPoses(detected)
  const out=new Map()
  let n=0
  for(const id of ORDER){
    if(info.skip?.has(id))continue
    await deps.progress?.(`Preparing mouth choices · ${++n} of ${FAMILIES.length}`)
    let pose,rows=[],mouthWidth=start
    if(id==='matched'){
      // The mouth as the match fitted it, at its committed width.
      pose=matched
      mouthWidth=state.head.values?.mouthWidth
    }else if(id==='bite'){
      // Drift is measured against the matched mouth's own render.
      const base=(await deps.contact(matched,posed(matched)))?.geometry
      for(const c of biteCandidates(detected)){
        const r=await deps.contact(c,posed(c))
        const drift=geometryDrift(photo,r?.geometry,base)
        rows.push({...c,touching:r?.contact?.touching??null,paired:r?.contact?.paired??null,drift:drift==null?null:+drift.toFixed(4)})
        if(fullContact(r?.contact))break
      }
      pose=rankBite(rows)
    }else pose=canonical[id]
    if(id!=='matched'&&widthTarget>0){
      const fitted=await deps.width(posed(pose),widthTarget)
      if(fitted!=null)mouthWidth=fitted
    }
    const choice={family:id,name:pose.name,expression:{...pose.expression},raw:{...pose.raw},mouthWidth,
      touching:pose.touching??null,probes:rows.map(({name,touching,paired,drift})=>({name,touching,paired,drift}))}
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
