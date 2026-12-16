import {applyAlign,fitLabels} from '../auto-align/apply.js'
import {applyAppearance} from '../appearance/apply.js'
import {cancellable} from '../auto-align/progress.js'
import {classify} from './classify.js'
import {planMatch} from './plan.js'
import {headlessPair,withPhotoReference} from './pair.js'
import {diffPaths,outsidePaths} from './diff.js'
import {applyExpression} from './expression.js'
import {scleraWhite,balance} from './skin.js'
import {freckleScore,freckleLook} from './freckles.js'
import {sampleHair,measureHair,pickHairStyle,epicStyleAttributes,FRINGE,browCover,BROW_HIDDEN} from './hair.js'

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
  const {detect,detectHead,segmentHair}=await import('../auto-align/detect.js')
  const pose=await detect(image,false)
  let face=await detect(image,true)
  if(face.error&&!pose.error)face=await detectHead(image,false,pose)
  // Optional: a missing hair package only costs the hairstyle step.
  const hair=face.error?null:await segmentHair(image).catch(e=>({error:e?.message||String(e)}))
  return {pose:pose.error?null:pose,face:face.error?null:face,hair,error:pose.error&&face.error?pose.error:null}
}

// The photo's own pixels, top-down, at most 1280 px on the long side.
function pixels(image){
  const w0=image.naturalWidth||image.width,h0=image.naturalHeight||image.height
  const scale=Math.min(1,1280/Math.max(w0,h0))
  const width=Math.max(1,Math.round(w0*scale)),height=Math.max(1,Math.round(h0*scale))
  const canvas=Object.assign(document.createElement('canvas'),{width,height})
  const g=canvas.getContext('2d',{willReadFrequently:true})
  g.drawImage(image,0,0,width,height)
  return {data:g.getImageData(0,0,width,height).data,width,height}
}

// Browser-only pieces load lazily so the orchestrator stays testable.
export const defaults={
  decode,
  detect:detectPhoto,
  pixels,
  compute:async(...args)=>(await import('../auto-align/index.js')).computeAlign(...args),
  appearance:async(...args)=>(await import('../appearance/solve.js')).computeAppearance(...args),
  locked:async s=>(await import('../../rig/schema.js')).isRigged(s),
  // Installed MetaHuman cuts (no project attachment needed), with the
  // length class their key encodes.
  hairStyles:async()=>(await (await import('../../hair-studio/epic-grooms.js')).installedGrooms())
    .map(({cut,name,id})=>({cut,name,id,...epicStyleAttributes(cut)})).filter(s=>s.length),
  groomFor:async cut=>{
    const {prepareEpicGroom}=await import('../../hair-studio/epic-grooms.js')
    const {settings}=await import('../../hair-studio/curves.js')
    await prepareEpicGroom(cut)
    return settings(cut)
  },
  bodyHeight:ctx=>ctx.stage?.figure?.geometry?.boundingBox?.max.y
}

// Replays one applied step onto a state. The guard diffs exactly this.
function applyStep(s,{step,applied}){
  if(step.region==='expression')return applyExpression(s,applied)
  if(step.region==='head'){
    // Turn and tilt only; keep the pitch the pose fit left.
    s.angles={...s.angles,head:[applied.yaw,applied.roll,s.angles.head?.[2]??0]}
    return s
  }
  if(step.region==='appearance'){
    applyAppearance(s,applied)
    if(applied.freckles?.values)s.look={...s.look,...applied.freckles.values}
    return s
  }
  if(step.region==='hair'){
    const {color,style}=applied
    if(color)s.look.hairColor=color
    // As the Hair panel applies a library cut (hair-studio/library.js applyStyle).
    if(style)Object.assign(s.look,{hair:'studio',groom:{...structuredClone(style.groom),title:style.name,libraryId:style.id,recentId:''},
      showHair:true,head:'none',shade:'studio'})
    return s
  }
  return applyAlign(s,applied)
}

const viewNames={Front:'Front photo',Back:'Back photo',Side:'Side photo'}
const regionNames={body:'Body',head:'Head',face:'Face',expression:'Expression',appearance:'Appearance',hair:'Hair colour'}

function summary(run){
  const {classified,plan,steps,changed}=run
  const parts=[classified.closeUp?'Close-up':viewNames[classified.view?.angle]??'Photo']
  for(const {step,applied,results,skipped} of steps){
    if(skipped){parts.push(regionNames[step.region]+' skipped · '+skipped);continue}
    if(step.region==='expression')parts.push('Expression · '+Object.keys(applied).join(', '))
    else if(step.region==='head')parts.push('Head · '+[applied.roll&&'tilt '+applied.roll+'°',applied.yaw&&'turn '+applied.yaw+'°'].filter(Boolean).join(', '))
    else if(step.region==='appearance'){
      const fitted=Object.keys(applied.info).filter(k=>applied.info[k].changed)
      parts.push('Appearance'+(fitted.length?' · '+fitted.join(', '):' unchanged'))
      if(applied.white)parts.push('White balance ×'+applied.white.map(g=>g.toFixed(2)).join('/'))
      if(applied.browsHidden)parts.push('Brows skipped · '+Math.round(100*applied.browsHidden)+'% hidden by hair')
      const f=applied.freckles
      if(f)parts.push(f.values?'Freckles · '+f.count+(f.count===1?' spot':' spots'):'Freckles skipped · '+f.reason)
    }else if(step.region==='hair'){
      const {color,style,measure,why,colorWhy}=applied
      if(style){
        const traits=[measure.length,measure.fringe>=FRINGE?'fringe':null].filter(Boolean).join(', ')
        parts.push('Hairstyle · '+style.name+(style.exact?'':' (closest available; photo: '+traits+')'))
      }else if(why)parts.push('Hairstyle skipped · '+why.replace(/^hairstyle: /,''))
      parts.push(color?'Hair colour '+color:'Hair colour skipped · '+colorWhy)
    }
    else{
      const shown=applied.changed.some(r=>r.mode==='neck')?applied.changed:results
      for(const {mode,changed:n} of shown)parts.push(fitLabels[mode]+(n?' · '+n+(n===1?' control':' controls'):' unchanged'))
    }
  }
  parts.push(...plan.notes)
  parts.push(changed.length?'Undo to restore':'Nothing changed')
  return parts.join(' · ')
}

// Drop → decode → detect → classify → plan → chained steps on one detached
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
      let state=base,facePlacement
      const steps=[]
      const done=(step,applied,results=[])=>{
        state=applyStep(structuredClone(state),{step,applied})
        steps.push({step,applied,results})
      }
      const stopped=()=>watch.cancelled||ctx.s!==original
      for(const step of plan.steps){
        try{
          if(step.region==='expression'||step.region==='head'){done(step,step.values??step.angles);continue}
          if(step.region==='hair'){
            const hair=sampleHair(deps.pixels(photo.image),found.face.points,{inside:found.pose?.inside})
            const color=hair?.uniform?hair.color:null
            const measure=found.hair?.data?measureHair(found.hair,found.face.points,found.pose?.points):null
            const pick=measure?pickHairStyle(measure,await deps.hairStyles()):null
            const style=pick&&{...pick,groom:await deps.groomFor(pick.cut)}
            if(stopped())return {cancelled:true}
            const why=found.hair?.error?'hairstyle: hair model unavailable':!found.hair?'hairstyle: no hair mask':
              !measure?.confident?'hairstyle: too little hair in view':!pick?'hairstyle: no installed style':null
            if(color||style)done(step,{color,style,measure,why,colorWhy:color?null:hair?'mixed colours around the head':'too little hair in view'})
            else steps.push({step,skipped:(hair?'mixed colours around the head':'too little hair in view')+(why?' · '+why:'')})
            continue
          }
          if(step.region==='appearance'){
            if(found.face.crop){steps.push({step,skipped:'face too small'});continue}
            let placement=facePlacement
            if(!placement){
              const pair=headlessPair(photo.image,'Front',true)
              const fit=await deps.compute(ctx,[pair],true,'photo',{base:state,progress:watch.progress})
              if(stopped())return {cancelled:true}
              placement=fit?.outcome?.placements?.[0]?.[1]
            }
            if(!placement){steps.push({step,skipped:'face not registered'});continue}
            const pair=headlessPair(photo.image,'Front',true,{placement})
            // The appearance readers find the registration in the Reference
            // board's front slot; give them the photo's own on a working copy.
            const cover=found.hair?.data?browCover(found.hair,found.face.points):null
            const hidden=cover?.some(c=>c>=BROW_HIDDEN)?Math.max(...cover):null
            // White-balance the face photo on the sclera before skin sampling.
            const white=found.face.photo?.data?scleraWhite(found.face.photo,found.face.points):null
            const data={...found.face,...(white?{photo:balance(found.face.photo,white.gains)}:{}),...(hidden?{browsHidden:true}:{})}
            const fit=await deps.appearance(ctx,withPhotoReference(state,pair),pair,data,step.mode,watch.progress)
            if(stopped())return {cancelled:true}
            // Freckles from the unbalanced photo (the measure compares each
            // spot with its own surroundings), written only above threshold.
            const shot=found.face.photo
            const freckles=shot?.data?freckleLook(freckleScore(shot,found.face.points)):null
            done(step,{...fit,browsHidden:hidden,white:white?.gains??null,freckles})
            continue
          }
          const pair=headlessPair(photo.image,step.angle,step.face,{height:deps.bodyHeight(ctx)})
          const fit=await deps.compute(ctx,[pair],step.face,step.scope,
            {base:state,progress:watch.progress,visibleJoints:plan.visibleJoints,mouthAware:!!step.mouthAware})
          if(stopped())return {cancelled:true}
          const {outcome,results=[]}=fit??{}
          if(!outcome?.state){steps.push({step,skipped:outcome?.error||outcome?.unchanged||'no result'});continue}
          if(step.face&&step.angle==='Front')facePlacement=outcome.placements?.[0]?.[1]
          // The photo is transient: never write a reference placement.
          done(step,{...outcome,placements:[]},results)
        }catch(e){
          if(e?.name==='AbortError')throw e
          // Name the step; nothing has been committed yet.
          return {error:regionNames[step.region]+' failed: '+(e?.message||String(e))+'. Nothing was applied.'}
        }
      }
      const outside=outsidePaths(base,state,plan.allowedPaths,plan.deniedPaths)
      if(outside.length)return {error:'Photo match stopped: a fit changed '+outside.slice(0,3).join(', ')+
        (outside.length>3?' and '+(outside.length-3)+' more':'')+' outside the visible regions. Nothing was applied.'}
      return {classified,plan,steps,changed:diffPaths(base,state)}
    }catch(e){
      if(e.name==='AbortError')return {cancelled:true}
      throw e
    }finally{
      watch.stop()
      photo?.release()
    }
  })
  if(!run||ctx.s!==original)return
  if(run.cancelled)return ctx.notify('Photo match cancelled.')
  if(run.error)return ctx.notify(run.error,true)
  if(run.changed.length){
    const applied=run.steps.filter(s=>s.applied!==undefined)
    const body=applied.some(({step,applied:a})=>step.region==='body'&&a.changed.some(r=>r.mode==='body'))
    let committed=false
    ctx.edit(s=>{
      for(const item of applied)applyStep(s,item)
      committed=true
    },'commit',{measure:body,resetFit:true,panel:true})
    // A rigged character's identity guard reverts by replacing ctx.s.
    if(!committed||ctx.s!==original)return
  }
  ctx.notify(summary(run),false,TOAST_MS)
  return run
}
