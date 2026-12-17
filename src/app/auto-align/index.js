import {fitFace} from './fit-face.js'
import {irisFractions,neutralEyes} from './iris-height.js'
import {fitIris,fitSmileScale} from './fit-iris.js'
import {fitMouthWidth} from '../match-image/mouth.js'
import {fitBody} from './fit-body.js'
import {correspondences} from './overlay.js'
import {detect,detectHead,hipCrop} from './detect.js'
import {createView} from './features.js'
import {faceControls,extremityControls} from './controls.js'
import {solve} from './solve.js'
import {isRigged} from '../../rig/schema.js'
import {applyAlign,fitLabels} from './apply.js'
import {cancellable} from './progress.js'

export {applyAlign}

// Detect and fit without committing. `base` lets callers chain several
// fits on one detached state; `progress` is the caller's cancellable
// reporter. Returns the outcome plus the views and results for the summary.
export async function computeAlign(ctx,pairs,face,scope,{base,progress,visibleJoints,mouthAware=false,hands,eyeOpen,mouthWidth}={}){
  const original=ctx.s
  const inspect=scope==='outline'
  if(inspect)scope='glutes'
  const facial=['face','shape','eyes','mouth'].includes(scope)
  const local=scope==='hands'||scope==='feet'
  const locked=isRigged(original)
  const skip=[],views=[],results=[]
  let irises
  async function refine(state,placements,info,valid){
    if(!irises)return state
    const front=views.find(v=>v.angle==='Front')
    // The pair's own entry: a transient photo is never in state.attachments.
    const camera=placements.find(([key])=>key===front.key)?.[1].camera??pairs.find(p=>p.key===front.key).item().camera
    const fit=await fitIris(ctx,state,irises,camera,valid,progress)
    if(!fit)return state
    info.iris=fit.result
    info.changed++
    return fit.state
  }
  const run={views,results,skip,scope,facial,local,locked}
  run.outcome=await (async()=>{
    let touched=false
    try{
      for(const pair of pairs){
        await progress('Detecting '+pair.angle.toLowerCase()+' landmarks',true)
        const image=pair.layer.querySelector('img')
        if(!image.src){
          if(!face&&['both','pose','body','glutes'].includes(scope))
            return {error:pair.angle+' reference is unavailable. Wait for it to load or replace it before fitting.'}
          skip.push(pair.angle+' is still loading')
          continue
        }
        if(facial&&pair.angle==='Back')continue
        const data=facial&&!face?await detectHead(image,pair.item().flip):await detect(image,face,pair.item().flip)
        // Photo match: hand landmarks found on the same (unflipped) photo.
        if(hands&&!face&&!pair.item().flip)data.hands=hands
        if(!face&&pair.angle==='Side'&&['both','pose','body'].includes(scope)&&ctx.body.head&&data.inside){
          // The optional crop comes from the body photo, never the portrait board.
          const crop=await detectHead(image,pair.item().flip,data).catch(()=>null)
          if(crop?.points)data.profile=crop
        }
        if(!face&&pair.angle==='Side'&&['both','body','glutes'].includes(scope)&&ctx.body.engine==='epic'&&data.inside)
          data.hip=hipCrop(image,pair.item().flip,data)
        const view=!data.error&&createView(ctx,pair,data,face,locked&&facial?'photo':scope,{mouthAware})
        if(!view){skip.push(pair.angle+' · '+(data.error||'Too few visible points'));continue}
        if(face&&!locked&&pair.angle==='Front'&&['face','shape','eyes'].includes(scope)&&neutralEyes(original.head))
          irises=irisFractions(data)
        views.push(view)
      }
      if(!views.length)return {error:(skip.join(' · ')||'Choose a front or profile photo')+'. Try a clearer crop.'}
      if(inspect){
        for(const v of views)v.calibrate(ctx.model)
        return {inspect:true}
      }
      let state=base??ctx.snapshot()
      const modes=scope==='photo'?[]:local?[scope]:facial?locked?[]:['face']:
        ['pose','body'].filter(k=>(scope==='both'||scope===k)&&(k==='pose'||!ctx.fixed&&!locked))
      touched=true
      const full=modes.includes('body')||modes.includes('pose')
      if(face&&!locked&&['face','shape'].includes(scope)){
        await progress('Measuring face contours',true)
        const fit=await fitFace(ctx,state,views,scope,progress)
        fit.state=await refine(fit.state,fit.placements,fit.info,fit.valid)
        const front=views.find(v=>v.angle==='Front')
        const camera=front&&(fit.placements.find(([key])=>key===front.key)?.[1].camera??pairs.find(p=>p.key===front.key).item().camera)
        // Photo match: scale the smile so the render's eyes and mouth match
        // the photo's (same detector), before fitting the mouth width.
        if(front&&eyeOpen&&mouthWidth){
          const smile=await fitSmileScale(ctx,fit.state,{open:eyeOpen,mouth:mouthWidth},camera,progress)
          if(smile){fit.state=smile.state;fit.info.smile=smile.result;fit.info.changed++}
        }
        // Photo match: the smile drops the lip corners from the shape fit, so
        // fit the mouth width on the rig with the photo's expression.
        if(mouthWidth&&ctx.body.head){
          const r=fitMouthWidth(fit.state,mouthWidth,s=>ctx.fitIdentity(false,s).positions.slice(),ctx.body.head.mirrorVertex)
          if(r&&r.value!==r.start){
            fit.state={...fit.state,head:{...fit.state.head,values:{...fit.state.head.values,mouthWidth:r.value}}}
            fit.info.mouth=r;fit.info.changed++
          }
        }
        await progress('Checking face fit',true)
        results.push(fit.info)
        return fit
      }
      if(scope==='glutes'){
        if(locked||ctx.fixed||ctx.body.engine!=='epic')return {error:'Choose an editable MetaHuman body.'}
        if(!views.some(v=>v.hipFrame))return {error:'Show an aligned side reference with the hips visible.'}
        const fit=await fitBody(ctx,state,views,['glutes'],progress)
        if(!fit.results.length)return {unchanged:'Glutes unchanged · No reliable improvement in the side profile.'}
        results.push(...fit.results)
        return {state:fit.state,placements:[]}
      }
      if(full){
        const fit=await fitBody(ctx,state,views,modes,progress,{visibleJoints})
        state=fit.state
        results.push(...fit.results)
      }else for(const mode of modes){
        await progress('Preparing '+mode+' fit',true)
        const m=ctx.fitIdentity(false,state)
        const controls=local?extremityControls(state,views,mode):faceControls(ctx,state,m,views,scope)
        const result=await solve(controls,s=>{
          const model=ctx.fitIdentity(false,s)
          return {model,residual:views.flatMap(v=>v.measure(model,mode).residual)}
        },(pass,i,n)=>progress('Fitting '+mode+' · pass '+(pass+1)+(n?' · '+(i+1)+'/'+n:'')))
        const {changed,start,end,count}=result
        results.push({mode,changed,start,end,count})
        state=result.state
        if(mode==='face')state=await refine(state,[],results.at(-1),controls.valid)
      }
      await progress('Checking alignment',true)
      const m=ctx.fitIdentity(false,state)
      const placements=views.map(view=>[view.key,{...view.measure(m,'photo').placement,
        ...(view.camera?{camera:view.camera}:{})}])
      return {state,placements}
    }catch(e){
      if(e.name==='AbortError')return {error:'Auto Align cancelled.'}
      throw e
    }finally{
      // Candidate evaluations share the live rig's mutable buffers.
      if(touched)ctx.draw()
    }
  })()
  if(run.outcome?.state)Object.assign(run.outcome,{changed:results.filter(r=>r.changed),local})
  return run
}

export async function autoAlign(ctx,pairs,face,scope,onOutline){
  if(ctx.loading||ctx.pending)return
  if(ctx.motion.active)return ctx.notify('Stop motion playback before fitting a still pose.',true)
  if(!pairs.length)return ctx.notify('Add a reference first.')
  const original=ctx.s
  const watch=cancellable(ctx,original)
  const run=await ctx.task('Detecting landmarks…',async()=>{
    watch.start()
    try{return await computeAlign(ctx,pairs,face,scope,{progress:watch.progress})}
    finally{watch.stop()}
  })
  const outcome=run?.outcome
  if(!outcome||original!==ctx.s)return
  const {views,results,skip,facial,locked}=run
  scope=run.scope
  if(outcome.unchanged){ctx.notify(outcome.unchanged);return}
  if(outcome.error){ctx.notify(outcome.error,true);return}
  if(outcome.inspect){
    onOutline?.(views,results,skip)
    return {inspected:true}
  }
  const {changed,placements}=outcome
  const body=changed.some(r=>r.mode==='body')
  const placementChanged=placements.some(([key,placement])=>
    Object.entries(placement).some(([field,value])=>original.attachments[key][field]!==value))
  let applied=false
  ctx.edit(s=>{
    applyAlign(s,outcome)
    applied=true
  },'commit',{measure:body,resetFit:true,panel:true})
  if(!applied||original!==ctx.s)return
  for(const view of views){
    const pair=pairs.find(p=>p.key===view.key)
    pair.matches=correspondences(view,pair.item(),face||facial)
  }
  const labels=fitLabels
  const detail=(changed.some(r=>r.mode==='neck')?changed:results).map(({mode,changed})=>labels[mode]+(changed?
    ' · '+changed+(changed===1?' control':' controls'):' unchanged'))
  for(const result of changed)if(result.mode==='face'){
    if(result.iris)detail.push('Iris vertical position '+(result.iris.delta>0?'+':'')+result.iris.delta)
    if(result.pitch!=null)detail.push('Head pitch '+result.pitch+'°')
    for(const [i,v] of views.entries()){
      if(v.angle==='Front'||result.after?.[i]==null)continue
      detail.push('Profile gap '+result.before[i].toFixed(1)+' → '+result.after[i].toFixed(1)+' px')
    }
  }
  const hips=changed.find(r=>r.mode==='glutes')
  if(hips)detail.push('Side gap '+hips.gapBefore.toFixed(1)+' → '+hips.gapAfter.toFixed(1)+' mm')
  if(scope==='photo')detail.push('Photos only')
  else if(!changed.length&&placementChanged)detail.push('Reference alignment only')
  if(scope!=='photo'&&(locked||!face&&ctx.fixed&&!facial))detail.push('Identity locked')
  for(const v of views)if(v.camera)detail.push(v.angle+' lens estimate · '+v.camera.focal+' mm')
  if(changed.length||placementChanged)detail.push('Undo to restore')
  const message=[views.map(v=>v.angle).join(' + '),...detail,...skip].join(' · ')
  ctx.notify(message)
  if(!face&&['body','both','glutes','pose'].includes(scope)&&ctx.body.engine==='epic'&&!locked&&!ctx.fixed)
    onOutline?.(views,results,skip)
  return {views:views.map(v=>({angle:v.angle,marks:v.marks.length,sections:v.spans.length,contour:v.outline?.samples.length})),results}
}
