// The mouth picker offered after a photo match: the mouth as the match left
// it, or one of six mouth states, with one click. The match itself keeps the
// expression it detected; nothing here runs unless the picker is opened.
// Pure apart from the injected probes.
import {mouthPoses,biteCandidates,sideCandidates,tuckCandidates,geometryDrift,OPENING,BITE_RAW} from './mouth-poses.js'

export const FAMILIES=[
  {id:'matched',label:'Matched',hint:'from the photo'},
  {id:'closed',label:'Closed'},
  {id:'smile',label:'Upper teeth'},
  {id:'bite',label:'Lip bite'},
  {id:'open',label:'Open'},
  {id:'biteLeft',label:'Left bite',hint:'their left'},
  {id:'biteRight',label:'Right bite',hint:'their right'}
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

// All choices own lip opening and bite pressure. Side bites and Match opening
// replace the manual upper-lip raises.
export const MOUTH_CHANNELS={expression:[...OPENING],raw:Object.keys(BITE_RAW)}
export const openingFamily={id:'opening',label:'Match opening',hint:'Preview'}
const sides={biteLeft:'L',biteRight:'R'}
const rollKey=side=>'mouthLowerLipRollIn'+side
const sideRaw=[...MOUTH_CHANNELS.raw,'mouthUpperLipRaiseL','mouthUpperLipRaiseR']
const swap=(current,chosen,keys)=>{
  const owns=k=>keys.includes(k.replace(/^CTRL_expressions\./,''))
  const out=Object.fromEntries(Object.entries(current??{}).filter(([k])=>!owns(k)))
  for(const [k,v] of Object.entries(chosen??{}))if(owns(k)&&v!=null)out[k]=v
  return out
}
// Writes a choice onto a state: its mouth channels over the state's current
// expression and raw values, and the mouth width fitted with it.
export function applyMouthChoice(s,choice,choices=[]){
  const raw=s.head.rawExpression
  const next=sides[choice.family]
  const keys=[...(next||choice.family==='opening'?sideRaw:MOUTH_CHANNELS.raw)]
  if(choice.tucked)keys.push(rollKey(next))
  // Retire only unchanged picker controls. Leave manual edits alone
  // when switching sides or returning to an ordinary pose.
  for(const c of choices){
    if(c?.family==='opening'&&same(s.head.expression,c.expression,OPENING)&&same(raw,c.raw,MOUTH_CHANNELS.raw)){
      for(const key of ['mouthUpperLipRaiseL','mouthUpperLipRaiseR'])
        if(c.raw[key]!=null&&same(raw,c.raw,[key]))keys.push(key)
    }
    const side=sides[c?.family]
    if(!side||!same(raw,c.raw,MOUTH_CHANNELS.raw))continue
    const lift='mouthUpperLipRaise'+side,roll=rollKey(side)
    if(!next&&c.raw?.[lift]>0&&same(raw,c.raw,[lift]))keys.push(lift)
    if(c.tucked&&side!==next&&same(raw,c.raw,[roll]))keys.push(roll)
  }
  const values=choice.mouthWidth===undefined?s.head.values:{...s.head.values,mouthWidth:choice.mouthWidth}
  s.head={...s.head,expression:swap(s.head.expression,choice.expression,MOUTH_CHANNELS.expression),
    rawExpression:swap(raw,choice.raw,keys),...(values?{values}:{})}
  return s
}

const same=(a={},b={},keys)=>{
  for(const k of keys){
    if((a?.[k]??0)!==(b?.[k]??0))return false
    const prefixed='CTRL_expressions.'+k
    if((a?.[prefixed]??0)!==(b?.[prefixed]??0))return false
  }
  return true
}
// The option the state's mouth currently shows (its mouth channels and
// width), or null after any other mouth edit. The first match in FAMILIES
// order wins (a detected closed mouth is Matched).
export function currentChoice(s,choices){
  const head=s?.head
  if(!head)return null
  for(const {id} of [openingFamily,...FAMILIES]){
    const c=choices?.find(x=>x?.family===id)
    if(!c)continue
    if(c.tucked&&!same(head.rawExpression,c.raw,[rollKey(sides[id])]))continue
    if(same(head.expression,c.expression,MOUTH_CHANNELS.expression)&&same(head.rawExpression,c.raw,sides[id]||id==='opening'?sideRaw:MOUTH_CHANNELS.raw)&&
      (c.mouthWidth===undefined||(head.values?.mouthWidth??0)===c.mouthWidth))return c.family
  }
  return null
}

export const ORDER=['matched','bite','closed','smile','open','biteLeft','biteRight']

// Compare the free side to the same smiling, closed pose at this width.
// Clearance counts lip columns without an adjacent incisor. More contact
// on the wrong side cannot be rescued by a wide or thick lip.
export function sideScore(on,off,restHeight){
  if(!on?.visible||!off||!(restHeight>0)||off.height<.8*restHeight||
    on.touching<=off.touching||on.visible<=off.visible)return null
  // Reward visible tooth area at contact (capped at ten pixels per column).
  return (on.incisor-off.incisor)/4+on.visible+on.touching-off.visible-off.touching+off.height+off.clear/4-on.lower-off.lower
}

// Compare to the shipped choice and smiling closed reference at the
// same width. Never trade a visible bite for a thinner but empty seam.
export function deeperContact(old,free,on,off,restHeight){
  return old?.height>0&&free?.height>0&&on?.lower===0&&off?.lower===0&&
    on.height<=.85*old.height&&off.height>=.8*free.height&&
    on.visible>=.7*old.visible&&sideScore(on,off,restHeight)!=null
}

async function cornerChoice(side,detected,closed,keepRaw,posed,start,target,deps){
  const other=side==='L'?'R':'L'
  const rest=w=>deps.side(posed(closed,w))?.[other]?.height
  function score(c,w,height){
    const read=deps.side(posed(c,w))
    return sideScore(read?.[side],read?.[other],height)
  }
  const height=rest(start)
  if(!(height>0))return null
  let best=null
  for(const c of sideCandidates(detected,side).map(keepRaw)){
    await deps.pause?.()
    const value=score(c,start,height)
    if(value!=null&&(!best||value>best.value))best={pose:c,value}
  }
  if(!best)return null
  let mouthWidth=start
  if(target>0){
    const w=await deps.width(posed(best.pose),target)
    // The width solver can change tooth visibility. Reject the width
    // rather than let an unsupported contact replace a valid starting pose.
    if(w!=null&&score(best.pose,w,rest(w))!=null)mouthWidth=w
  }
  // Reuse the cached width and mask reads. One extra depth pass when
  // the first candidate qualifies. Do not move the jaw or free lip.
  const old=deps.side(posed(best.pose,mouthWidth))
  const reference=rest(mouthWidth)
  for(const pose of tuckCandidates(best.pose,side)){
    await deps.pause?.()
    const read=deps.side(posed(pose,mouthWidth))
    if(deeperContact(old?.[side],old?.[other],read?.[side],read?.[other],reference))
      return {pose,mouthWidth,tucked:true}
  }
  return {pose:best.pose,mouthWidth}
}

// What the match hands the picker (match-image/index.js):
//   state: the committed state; start: its mouth width before the width fit;
//   camera: the front face fit's camera; photo: the photo's mouthGeometry;
//   widthTarget: the width fit's target, or null when the match ran none;
//   prepared: choices from an earlier, stopped preparation (kept; one
//   stopped between ready and its thumbnail gets the thumbnail now).
//   unavailable: side choices already ruled out for this offer.
// deps: contact(pose, state) -> {geometry, contact:{paired,touching}};
// width(state, target) -> fitted width or null; thumbnail(state) -> image
// URL; progress(text); ready(choice) as soon as a choice's pose and width
// exist (clickable), shown(choice) once its thumbnail is set.
// side(state) reads the two anatomical halves synchronously. Start probes on
// `state` at width `start`, the width the match's own width fit started from.
export async function prepareChoices(info,deps){
  const {state,start,photo,widthTarget}=info
  const detected=state.head.expression??{}
  const matched={name:'matched',expression:{...detected},raw:{...state.head.rawExpression??{}}}
  const posed=(c,width=start)=>({...state,head:{...state.head,expression:{...c.expression},rawExpression:{...c.raw},
    ...(width===undefined?{}:{values:{...state.head.values,mouthWidth:width}})}})
  // Preview and test contact with the same overrides a click preserves.
  const keepRaw=c=>({...c,raw:swap(matched.raw,c.raw,MOUTH_CHANNELS.raw)})
  const forSide=c=>({...c,raw:swap(matched.raw,c.raw,sideRaw)})
  const canonical=mouthPoses(detected)
  const out=new Map()
  let n=0,sideStarted=false
  for(const id of ORDER){
    const side=sides[id]
    if(side&&info.unavailable?.has(id))continue
    if(side&&!sideStarted){
      sideStarted=true
      await deps.idle?.()
    }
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
    let pose,mouthWidth=start,tucked=false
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
    }else if(side){
      const result=await cornerChoice(side,detected,forSide(canonical.closed),forSide,posed,start,widthTarget,deps)
      if(!result){
        deps.unavailable?.(id)
        continue
      }
      pose=result.pose
      mouthWidth=result.mouthWidth
      tucked=result.tucked
    }else pose=keepRaw(canonical[id])
    if(id!=='matched'&&!side&&widthTarget>0){
      const fitted=await deps.width(posed(pose),widthTarget)
      if(fitted!=null)mouthWidth=fitted
    }
    const choice={family:id,expression:{...pose.expression},raw:{...pose.raw},mouthWidth}
    if(side){
      const roll=rollKey(side)
      choice.roll=choice.raw[roll]??choice.raw['CTRL_expressions.'+roll]??0
      choice.lift=choice.raw['mouthUpperLipRaise'+side]
      if(tucked)choice.tucked=true
    }
    out.set(id,choice)
    deps.ready?.(choice)
    choice.thumbnail=await deps.thumbnail(posed(pose,mouthWidth))
    deps.shown?.(choice)
  }
  return FAMILIES.map(f=>out.get(f.id)??null)
}

// One click: ONE undoable commit edit (ctx.edit snapshots the state before
// it; Undo restores that snapshot whole). Returns whether it was written.
export function chooseMouth(ctx,choice,choices){
  if(!choice||ctx.loading)return false
  let written=false
  ctx.edit(s=>{applyMouthChoice(s,choice,choices);written=true},'commit',{panel:true})
  return written
}
