// The mouth picker offered after a photo match: four mouth states the user
// can switch to with one click when the automatic mouth fit
// (mouth-state.js chooseMouthState) got it wrong. Pure apart from the
// injected probes, so the choice of pose behind each option is testable.
import {mouthCandidates,refinements,stateScore,geometryDrift,BITE_UPPER_LIP,REFINE_STEP} from './mouth-state.js'

const round=v=>+Math.max(0,Math.min(1,v)).toFixed(2)

export const FAMILIES=[
  {id:'closed',label:'Closed'},
  {id:'smile',label:'Smile',hint:'upper teeth'},
  {id:'bite',label:'Lip bite'},
  {id:'open',label:'Open'}
]

// A candidate's family from its chooser name (mouth-state.js mouthCandidates
// and refinements): closed, upper*, bite*, open*. The baseline (the detected
// expression) and any unnamed pose are read from their channels instead.
export function familyOf(c){
  const name=c?.name??''
  if(name==='closed')return 'closed'
  if(name.startsWith('upper'))return 'smile'
  if(name.startsWith('bite'))return 'bite'
  if(name.startsWith('open'))return 'open'
  return familyOfPose(c?.expression,c?.raw)
}

// PARTED: below this a channel is read as not parting the lips. Not derived
// from data: half the smallest lift any candidate uses (upperLip .35 on
// bite-), rounded down, so detector noise on a closed mouth stays closed.
export const PARTED=.1
export function familyOfPose(expression={},raw={}){
  const e=expression??{},r=raw??{}
  if((r.mouthLowerLipBiteL??0)>0||(r.mouthLowerLipBiteR??0)>0)return 'bite'
  if((e.jawOpen??0)>=PARTED||(e.lowerLip??0)>=PARTED||(e.stretch??0)>=PARTED)return 'open'
  if((e.upperLip??0)>=PARTED)return 'smile'
  return 'closed'
}

// The chooser's best scored row in a family; null when it scored none.
// Ties keep the earlier row (the chooser's probe order).
export function pickFamily(rows,family){
  let best=null
  for(const r of rows??[]){
    if(r?.score==null||familyOf(r)!==family)continue
    if(!best||r.score<best.score)best=r
  }
  return best
}

// The poses a family is probed with when the chooser has no scored row for
// it, from the detected expression (the chooser's baseline): the canonical
// state plus the chooser's own refinements of it.
export function familyCandidates(expression,family){
  const all=mouthCandidates(expression)
  if(family==='bite')return biteCandidates(expression)
  if(family==='closed'){
    const closed=all.find(c=>c.name==='closed')
    // A baseline that parts nothing is the closed state already.
    return [closed??{...all[0],name:'closed'}]
  }
  const name=family==='smile'?'upper':'open'
  const c=all.find(x=>x.name===name)
  return [c,...refinements(c)]
}

// The bite family (round 15): canonical, lift +/- one REFINE_STEP, one-sided
// pressure, and the half-pressure light bite one step below the bite lift.
export function biteCandidates(expression){
  const bite=mouthCandidates(expression).find(c=>c.name==='bite')
  return [bite,...refinements(bite),
    {name:'biteLight',expression:{...bite.expression,upperLip:round(BITE_UPPER_LIP-REFINE_STEP)},
      raw:{mouthLowerLipBiteL:.5,mouthLowerLipBiteR:.5}}]
}

// The user asked for a lip bite, so the bite probes are ranked without the
// face parser: most touching columns (an upper incisor meeting the lower lip
// in the depth-tested 3D pass, mouth-masks.js), then the least geometry
// drift (mouth-state.js geometryDrift), then probe order. With no contact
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
export function currentChoice(s,choices){
  const head=s?.head
  if(!head)return null
  for(const c of choices??[]){
    if(!c)continue
    if(same(head.expression,c.expression)&&same(head.rawExpression,c.raw)&&
      (c.mouthWidth===undefined||(head.values?.mouthWidth??0)===c.mouthWidth))return c.family
  }
  return null
}

// What the match hands the picker (match-image/index.js):
//   state: the committed state; start: its mouth width before the width fit;
//   target, parse, camera: the chooser's photo read, parser and camera;
//   tried: the chooser's scored rows (tried[0] the baseline);
//   widthTarget: the width fit's target, or null when the match ran none;
//   auto: the family the automatic fit left; skip: families already prepared.
// deps: contact(c, state) -> {geometry, contact:{paired,touching}} (no parser);
// measure(c, state) -> read (parser; only for a family the chooser never
// scored); width(state, target) -> fitted width or null; thumbnail(state)
// -> image URL; progress(text); ready(choice) as soon as a choice's pose
// and width exist (clickable), shown(choice) once its thumbnail is set;
// score(read, c) replaces the chooser's stateScore (tests only).
// Order: the automatic choice, then the lip bite, then the rest as shown.
// Returns the choices in FAMILIES order (null where none could be made).
// Every probe and score is on `state` at width `start`, as the chooser ran.
export const ORDER=['bite','closed','smile','open']
export async function prepareChoices(info,deps){
  const {state,start,target,tried,widthTarget,auto}=info
  const base=tried?.[0]
  if(!base?.read)return []
  const detected=base.expression??{}
  const posed=(c,width=start)=>({...state,head:{...state.head,expression:{...c.expression},rawExpression:{...c.raw},
    ...(width===undefined?{}:{values:{...state.head.values,mouthWidth:width}})}})
  const score=async c=>{
    const read=await deps.measure(c,posed(c))
    const value=!read?null:deps.score?deps.score(read,c):stateScore(target,read,base.read)
    return {...c,read,score:value??null}
  }
  const out=new Map()
  const order=[auto,...ORDER.filter(id=>id!==auto)]
  let n=0
  for(const id of order){
    if(info.skip?.has(id))continue
    await deps.progress?.(`Preparing mouth choices · ${++n} of ${FAMILIES.length}`)
    let pose,rows=[]
    if(id===auto){
      // The automatic fit's own pose and width, as committed.
      pose={name:'auto',expression:{...state.head.expression??{}},raw:{...state.head.rawExpression??{}}}
    }else if(id==='bite'){
      for(const c of biteCandidates(detected)){
        const r=await deps.contact(c,posed(c))
        const drift=r?geometryDrift(target,r,base.read):null
        rows.push({...c,touching:r?.contact?.touching??null,paired:r?.contact?.paired??null,drift:drift==null?null:+drift.toFixed(4)})
        if(fullContact(r?.contact))break
      }
      pose=rankBite(rows)
    }else{
      pose=pickFamily(tried,id)
      if(!pose){
        for(const c of familyCandidates(detected,id))rows.push(await score(c))
        pose=pickFamily(rows,id)
      }
    }
    if(!pose){out.set(id,null);continue}
    let mouthWidth=id===auto?state.head.values?.mouthWidth:start
    if(id!==auto&&widthTarget>0){
      const fitted=await deps.width(posed(pose),widthTarget)
      if(fitted!=null)mouthWidth=fitted
    }
    const choice={family:id,name:pose.name,expression:{...pose.expression},raw:{...pose.raw},mouthWidth,
      auto:id===auto,score:pose.score??null,touching:pose.touching??null,
      probes:rows.map(r=>id==='bite'?{name:r.name,touching:r.touching,paired:r.paired,drift:r.drift}:{name:r.name,score:r.score})}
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
