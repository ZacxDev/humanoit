import {applyAlign,fitLabels} from '../auto-align/apply.js'
import {cancellable} from '../auto-align/progress.js'
import {classify} from './classify.js'
import {planMatch} from './plan.js'
import {headlessPair} from './pair.js'
import {diffPaths,outsidePaths} from './diff.js'

const TOAST_MS=8000

async function decode(file){
  const url=URL.createObjectURL(file)
  const image=new Image()
  image.src=url
  try{await image.decode()}
  catch{URL.revokeObjectURL(url);throw Error('Could not read that image.')}
  return {image,release:()=>URL.revokeObjectURL(url)}
}

// Face on the whole photo; for a full-length photo fall back to a crop
// around the pose head, which also yields photo-space points.
async function detectPhoto(image){
  const {detect,detectHead}=await import('../auto-align/detect.js')
  const pose=await detect(image,false)
  let face=await detect(image,true)
  if(face.error&&!pose.error)face=await detectHead(image,false,pose)
  return {pose:pose.error?null:pose,face:face.error?null:face,error:pose.error&&face.error?pose.error:null}
}

// Browser-only pieces load lazily so the orchestrator stays testable.
export const defaults={
  decode,
  detect:detectPhoto,
  compute:async(...args)=>(await import('../auto-align/index.js')).computeAlign(...args),
  locked:async s=>(await import('../../rig/schema.js')).isRigged(s),
  bodyHeight:ctx=>ctx.stage?.figure?.geometry?.boundingBox?.max.y
}

const viewNames={Front:'Front photo',Back:'Back photo',Side:'Side photo'}

function summary(run){
  const {classified,plan,steps,changed}=run
  const parts=[classified.closeUp?'Close-up':viewNames[classified.view?.angle]??'Photo']
  for(const {step,applied,results,skipped} of steps){
    if(skipped){parts.push((step.region==='face'?'Face':'Body')+' skipped · '+skipped);continue}
    const shown=applied.changed.some(r=>r.mode==='neck')?applied.changed:results
    for(const {mode,changed:n} of shown)parts.push(fitLabels[mode]+(n?' · '+n+(n===1?' control':' controls'):' unchanged'))
  }
  parts.push(...plan.notes)
  parts.push(changed.length?'Undo to restore':'Nothing changed')
  return parts.join(' · ')
}

// Drop → decode → detect → classify → plan → chained fits on one detached
// state → guard → ONE undoable edit → toast.
export async function matchImage(ctx,file,deps=defaults){
  if(ctx.loading||ctx.pending)return
  if(ctx.motion?.active)return ctx.notify('Stop motion playback before matching a photo.',true)
  const original=ctx.s
  const locked=await deps.locked(original)
  if(ctx.s!==original)return
  const watch=cancellable(ctx,original)
  const run=await ctx.task('Reading photo…',async()=>{
    watch.start()
    let photo
    try{
      photo=await deps.decode(file)
      await watch.progress('Detecting landmarks',true)
      const found=await deps.detect(photo.image)
      await watch.progress('Reading the photo',true)
      const classified=classify(found)
      if(!classified.person)return {error:found.error??'No person found in that photo.'}
      const plan=planMatch(classified,{locked,fixed:!!ctx.fixed,engine:original.engine})
      const base=ctx.snapshot()
      let state=base
      const steps=[]
      for(const step of plan.steps){
        const pair=headlessPair(photo.image,step.angle,step.face,{height:deps.bodyHeight(ctx)})
        const fit=await deps.compute(ctx,[pair],step.face,step.scope,
          {base:state,progress:watch.progress,visibleJoints:plan.visibleJoints})
        if(watch.cancelled||ctx.s!==original)return {cancelled:true}
        const {outcome,results=[]}=fit??{}
        if(!outcome?.state){steps.push({step,skipped:outcome?.error||outcome?.unchanged||'no result'});continue}
        // The photo is transient: never write a reference placement.
        const applied={...outcome,placements:[]}
        state=applyAlign(structuredClone(state),applied)
        steps.push({step,applied,results})
      }
      const outside=outsidePaths(base,state,plan.allowedPaths)
      if(outside.length)return {error:'Photo match stopped: a fit changed '+outside.slice(0,3).join(', ')+
        (outside.length>3?' and '+(outside.length-3)+' more':'')+' outside the visible regions. Nothing was applied.'}
      return {classified,plan,steps,changed:diffPaths(base,state)}
    }finally{
      watch.stop()
      photo?.release()
    }
  })
  if(!run||ctx.s!==original)return
  if(run.cancelled)return ctx.notify('Photo match cancelled.')
  if(run.error)return ctx.notify(run.error,true)
  if(run.changed.length){
    const outcomes=run.steps.filter(s=>s.applied).map(s=>s.applied)
    const body=outcomes.some(o=>o.changed.some(r=>r.mode==='body'))
    let applied=false
    ctx.edit(s=>{
      for(const outcome of outcomes)applyAlign(s,outcome)
      applied=true
    },'commit',{measure:body,resetFit:true,panel:true})
    // A rigged character's identity guard reverts by replacing ctx.s.
    if(!applied||ctx.s!==original)return
  }
  ctx.notify(summary(run),false,TOAST_MS)
  return run
}
