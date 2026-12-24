import {applyAlign,fitLabels} from '../auto-align/apply.js'
import {applyAppearance} from '../appearance/apply.js'
import {cancellable} from '../auto-align/progress.js'
import {classify} from './classify.js'
import {planMatch} from './plan.js'
import {headlessPair,withPhotoReference} from './pair.js'
import {diffPaths,outsidePaths} from './diff.js'
import {applyExpression,mouthWeight,blendshapesOf} from './expression.js'
import {pigmentGroom} from './hair-pigment.js'
import {photoMouthRatio} from './mouth.js'
import {applyNose} from './nose/apply.js'
import {mouthGeometry} from './mouth-poses.js'
import {smileTarget} from './smile.js'
import {eyeOpening} from '../auto-align/eye-open.js'

// Front face fit targets measured on the photo itself: eye opening (fitted on
// a render) and, when the posed mouth drops the lip corners, mouth width.
export function faceTargets(face,expressionMapped=true){
  const out={eyeOpen:eyeOpening(face.points)}
  if(mouthWeight(blendshapesOf(face))<1)out.mouthWidth=photoMouthRatio(face.points)
  const target=expressionMapped&&smileTarget(face)
  if(target)out.smileTarget=target
  return out
}
import {freckleScore,freckleLook} from './freckles.js'
import {hairColor,measureHair,pickHairStyle,groomAttributes,FRINGE,browCover,BROW_HIDDEN} from './hair.js'
import {measureViewHair,viewHairColor} from './views.js'
import {scanHair,draftDesign,draftHair,draftReason} from './hair-draft.js'

const TOAST_MS=8000
// The probe camera's largest turn or tilt (degrees) the mouth picker renders from.
export const MOUTH_PICKER_TURN=15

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
  const {detect,detectHead,segmentHair,segmentPerson,detectHands}=await import('../auto-align/detect.js')
  const pose=await detect(image,false)
  let face=await detect(image,true)
  if(face.error&&!pose.error)face=await detectHead(image,false,pose)
  // Optional: a missing hair package only costs the hairstyle step.
  const hair=face.error?null:await segmentHair(image).catch(e=>({error:e?.message||String(e)}))
  // Optional: a missing hand package leaves the pose wrist targets.
  const hands=pose.error?null:await detectHands(image).catch(()=>null)
  // Optional: without the person segmenter a side-on or turned-away head is
  // not read, and a face found on a cap or a pattern is not checked.
  const segment=await segmentPerson(image).catch(e=>({error:e?.message||String(e)}))
  return {pose:pose.error?null:pose,face:face.error?null:face,hair,hands,segment:segment?.data?segment:null,
    segmentError:segment?.error??null,error:pose.error&&face.error?pose.error:null}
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
  mouth:async(...args)=>(await import('../auto-align/fit-iris.js')).fitMouthWidth(...args),
  // The closed-loop nose fit (nose/step.js). Never interactive: without its installed models it skips.
  nose:async(ctx,state,camera,image,face,progress)=>{
    const [{fitNoseToPhoto},{installedModelBytes,modelsInstalled}]=await Promise.all([import('./nose/step.js'),import('../package-install.js')])
    return fitNoseToPhoto(ctx,state,camera,image,face,{installed:modelsInstalled,bytesOf:installedModelBytes,progress})
  },
  locked:async s=>(await import('../../rig/schema.js')).isRigged(s),
  hairStyles:()=>hairStyles(),
  groomFor,
  // Upstream 1.2's portrait hair draft (hair-draft.js). A drop draft is not
  // research-only hair (hair-studio/export-terms.js photoDraft), so hiding
  // research hair does not turn it off.
  draftHair,
  previewStyles:async()=>(await import('./hair-probe.js')).previewStyles(),
  selectedPreset:async style=>(await import('./hair-probe.js')).selectedPreset(style),
  compareHair:async(...args)=>(await import('./hair-probe.js')).compareHair(...args),
  // The studio renders a custom cut from its attached wig; ctx.edit does
  // not load attachments, so attach it before the edit draws.
  attachGroom:async(ctx,item)=>{
    const studio=ctx.stage?.figure?.studio
    if(!studio||!item||studio.assetId===item.id)return
    const {getAsset}=await import('../storage.js')
    studio.attach(item.id,await getAsset(item.id))
  },
  bodyHeight:ctx=>ctx.stage?.figure?.geometry?.boundingBox?.max.y
}

// Every style the Hair panel's library offers from packages: library hair
// packs (installed or downloadable), with length and fringe measured from
// their strands. A downloadable pack carries its catalog traits and
// installed:false. A style that fails to load is left out rather than
// failing the match. Upstream 1.2 retired the two packaged MetaHuman cuts
// (curves.js retiredCut): library packs are the only installed source.
async function hairSources(){
  const [{hairPackages,installed,readLibraryFile},{readStyle},{decodeAsset}]=
    await Promise.all([import('../../content/character-library.js'),
      import('../../hair-studio/bake.js'),import('../../hair-studio/import.js')])
  return {hairPackages,installed,
    // Strand-only wigs carry their curves; a mesh wig without them has none.
    libraryFibers:async item=>{const {asset}=readStyle(await readLibraryFile(item.keys[1]));return asset?decodeAsset(asset).fibers:null}}
}
const measured=new Map()
export async function hairStyles(sources){
  const {hairPackages,installed,libraryFibers}=sources??await hairSources()
  const library=hairPackages.map(async item=>{
    const style={source:'library',name:item.title,id:'library:'+item.id}
    if(!await installed(item))return {...style,installed:false,...item.traits}
    const key=item.id+'@'+item.revision
    if(!measured.has(key)){
      const fibers=await libraryFibers(item)
      measured.set(key,fibers?groomAttributes(fibers):item.traits)
    }
    return {...style,...measured.get(key)}
  })
  const rows=await Promise.allSettled(library)
  return rows.filter(r=>r.status==='fulfilled'&&r.value?.length).map(r=>r.value)
}

// The picked style's groom and attachment, read as the Library card does.
async function groomFor(style){
  if(style.source==='library'){
    const [{hairPackages},{readPackageHair},{validateGroom}]=await Promise.all([import('../../content/character-library.js'),
      import('../../hair-studio/library.js'),import('../../hair-studio/curves.js')])
    const pack=hairPackages.find(item=>'library:'+item.id===style.id)
    const {groom,item}=await readPackageHair(pack)
    validateGroom(groom,!!item)
    return {groom,item}
  }
  throw Error('This hairstyle is no longer available. Choose a different hairstyle.')
}

// Replays one applied step onto a state. The guard diffs exactly this.
function applyStep(s,{step,applied}){
  if(step.region==='expression')return applyExpression(s,applied)
  if(step.region==='head'){
    // Turn and tilt only; keep the pitch the pose fit left.
    s.angles={...s.angles,head:[applied.yaw,applied.roll,s.angles.head?.[2]??0]}
    return s
  }
  if(step.region==='mouth'){
    s.head={...s.head,values:{...s.head.values,mouthWidth:applied.value}}
    return s
  }
  if(step.region==='nose')return applyNose(s,applied)
  if(step.region==='appearance'){
    applyAppearance(s,applied)
    if(applied.freckles?.values)s.look={...s.look,...applied.freckles.values}
    return s
  }
  if(step.region==='hair'){
    const {style}=applied
    // The look keeps the sampled colour. A drafted cut's shell correction is the
    // strand renderer's (hair-studio/shell-tint.js).
    const color=applied.color
    const shellBefore=s.look.groom?.shellTint===true
    if(color)s.look.hairColor=color
    // As the Hair panel applies a library cut (hair-studio/library.js applyStyle),
    // with the sampled colour instead of the style's own.
    if(style){
      Object.assign(s.look,{hair:'studio',groom:{...structuredClone(style.groom),title:style.name,libraryId:style.id,recentId:''},
        showHair:true,head:'none',shade:'studio'})
      if(style.item)s.attachments.groom=structuredClone(style.item)
      else delete s.attachments.groom
      // Colour refused: the look keeps its previous colour. Only a designed
      // shell's look colour is known to be a true sample; any other (a library
      // or user colour, or a draft from before the correction moved to the
      // renderer, which stored the corrected tint) is drawn as stored, so the
      // new shell is not corrected on top of it.
      if(!color&&!shellBefore&&s.look.groom.shellTint===true){
        const {shellTint,...groom}=s.look.groom
        s.look.groom=groom
      }
    }
    // A style's accent, roots and sheen would override the sample (see hair-pigment.js).
    if(color&&s.look.groom)s.look.groom=pigmentGroom(s.look.groom,color)
    return s
  }
  return applyAlign(s,applied)
}

const viewNames={Front:'Front photo',Back:'Back photo',Side:'Side photo'}
const regionNames={body:'Body',head:'Head',face:'Face',expression:'Expression',appearance:'Appearance',mouth:'Mouth width',nose:'Nose shape',hair:'Hair colour'}

function summary(run){
  const {classified,plan,steps,changed}=run
  const parts=[classified.closeUp?'Close-up':viewNames[classified.view?.angle??classified.hairView?.angle]??'Photo']
  for(const {step,applied,results,skipped,silent} of steps){
    if(skipped){if(!silent)parts.push(regionNames[step.region]+' skipped · '+skipped);continue}
    if(step.region==='expression')parts.push('Expression · '+Object.keys(applied).join(', '))
    else if(step.region==='head')parts.push('Head · '+[applied.roll&&'tilt '+applied.roll+'°',applied.yaw&&'turn '+applied.yaw+'°'].filter(Boolean).join(', '))
    else if(step.region==='appearance'){
      const fitted=Object.keys(applied.info).filter(k=>applied.info[k].changed)
      parts.push('Appearance'+(fitted.length?' · '+fitted.join(', '):' unchanged'))
      if(applied.browsHidden)parts.push('Brows skipped · '+Math.round(100*applied.browsHidden)+'% hidden by hair')
      const f=applied.freckles
      if(f)parts.push(f.values?'Freckles · '+f.count+(f.count===1?' spot':' spots'):'Freckles skipped · '+f.reason)
    }else if(step.region==='mouth')parts.push('Mouth width '+(applied.value>applied.start?'+':'')+(applied.value-applied.start))
    else if(step.region==='nose')parts.push('Nose shape · '+applied.dx.filter(Boolean).length+' sliders')
    else if(step.region==='hair'){
      const {color,style,measure,why,colorWhy}=applied
      if(style){
        const traits=[measure.length,measure.fringe>=FRINGE?'fringe':null].filter(Boolean).join(', ')
        const notes=[...applied.draftError?['draft skipped: '+draftReason(applied.draftError)]:[],
          // scanHair: hair touching the photo's edge, so the measured tips may stop short of the real ones.
          ...style.warnings?.includes('cropped hair')?['hair cut off by the photo edge; length may be short']:[],
          ...style.exact?[]:['closest available; photo: '+traits],
          ...style.noBangs?['no installed style has bangs']:[],
          ...style.download?['better match: '+style.download.name+' · download it in Settings → Packages']:[]]
        parts.push('Hairstyle · '+style.name+(notes.length?' ('+notes.join('; ')+')':''))
      }else if(why)parts.push('Hairstyle skipped · '+why.replace(/^hairstyle: /,''))
      parts.push(color?'Hair colour '+color:'Hair colour skipped · '+colorWhy)
    }
    else{
      const shown=applied.changed.some(r=>r.mode==='neck')?applied.changed:results
      for(const {mode,changed:n} of shown)parts.push(fitLabels[mode]+(n?' · '+n+(n===1?' control':' controls'):' unchanged'))
      const face=results.find(r=>r.mode==='face')
      if(face?.smile)parts.push(face.smile.lift?.some(Boolean)?'Smile corners fitted':'Smile ×'+Number(face.smile.scale.toFixed(2)))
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
      // Neither detector found anything: say what they cannot read.
      if(!classified.person)return {error:found.error==='No clear pose'?'No face or body found. Side-on and turned-away heads are not detected: try a photo facing the camera.':found.error??'No person found in that photo.'}
      const plan=planMatch(classified,{locked,fixed:!!ctx.fixed,engine:original.engine})
      // A hairstyle needs a MetaHuman's strand renderer, the check upstream's
      // hair design tools make (automation/design.js). Others keep only the colour.
      const hairCapable=original.engine==='epic'
      const base=ctx.snapshot()
      let state=base,facePlacement,mouthWidth=null
      const steps=[]
      const done=(step,applied,results=[])=>{
        state=applyStep(structuredClone(state),{step,applied})
        steps.push({step,applied,results})
      }
      const stopped=()=>watch.cancelled||ctx.s!==original
      for(const step of plan.steps){
        try{
          if(step.region==='expression'||step.region==='head'){done(step,step.values??step.angles);continue}
          if(step.region==='hair'&&step.view){
            // A side-on or turned-away head: hair from the person segmenter's
            // head (views.js). No fringe is read; the forehead is not seen.
            const blob=classified.head.blob
            const measure=measureViewHair(found.segment,blob,found.pose?.points)
            const tone=viewHairColor(deps.pixels(photo.image),found.segment,blob,measure)
            const color=tone.color??null,colorWhy=color?null:tone.reason
            const pick=measure?.confident&&hairCapable?pickHairStyle(measure,await deps.hairStyles()):null
            const style=pick?.id?{...pick,...await deps.groomFor(pick)}:null
            if(stopped())return {cancelled:true}
            const why=!hairCapable?'hairstyle: this character has no hair':!measure?'hairstyle: head not measured':!measure.confident?'hairstyle: too little hair in view':
              !style?'hairstyle: no installed style'+(pick?.download?' · '+pick.download.name+' matches · download it in Settings → Packages':''):null
            if(color||style)done(step,{color,style,measure,why,colorWhy})
            else steps.push({step,skipped:colorWhy+(why&&why!=='hairstyle: '+colorWhy?' · '+why:'')})
            continue
          }
          if(step.region==='hair'){
            // Colour from the segmenter's hair pixels only (hair.js hairColor).
            const mask=found.hair?.data?found.hair:null
            const tone=mask?hairColor(deps.pixels(photo.image),mask,found.face.points):null
            const color=tone?.color??null
            const colorWhy=color?null:mask?tone.reason:found.hair?.error?'hair model unavailable':'no hair mask'
            const measure=found.hair?.data?measureHair(found.hair,found.face.points,found.pose?.points):null
            // A hairstyle drafted from this photo (upstream's portrait draft).
            // Else (a scan the drafter refuses, or hidden research hair) the
            // closest library style that puts no fringe over a forehead the
            // photo shows bare; with none, the hairstyle is left as it was
            // (round 3 of the merge eval: a fringed fallback lifted skin error
            // on two bare-forehead faces for one gain). `path` records which
            // one ran.
            let style=null,path=null,draftError=null,pick=null,comparison=null,draftAsset
            if(measure?.confident&&hairCapable&&deps.draftHair){
              try{
                const scan=(deps.scanHair??scanHair)(found.hair,found.face.points,deps.pixels(photo.image))
                const design=draftDesign(scan.spec,{fringe:measure.fringe>=FRINGE})
                const drafted=await deps.draftHair(design)
                draftAsset=drafted.asset
                const traits=groomAttributes(drafted.fibers)??{}
                style={source:'draft',id:'',name:drafted.name,groom:drafted.groom,item:drafted.item,persist:drafted.persist,
                  length:traits.length??null,fringe:traits.fringe??null,belowChin:traits.belowChin,exact:true,family:design.family,
                  warnings:scan.warnings??[]}
                path='draft'
              }catch(e){draftError=e?.message||String(e)}
            }
            // Compare actual coverage before accepting a draft. A failed
            // probe keeps the draft. The unprobed fallback below retains
            // its stricter catalogue fringe exclusion.
            if(style&&facePlacement&&deps.compareHair&&!stopped()){
              try{
                const styles=(await deps.previewStyles()).filter(s=>s.installed!==false&&s.source==='library')
                if(styles.length&&!stopped()){
                  const lookFor=candidate=>applyStep({look:{...state.look},attachments:{}},
                    {step,applied:{style:candidate,color}}).look
                  comparison=await deps.compareHair(ctx,{state,camera:facePlacement.camera,mask,face:found.face,
                    draft:{...style,asset:draftAsset},styles,lookFor,progress:watch.progress})
                  const winner=styles.find(s=>s.id===comparison?.winner)
                  if(winner&&!stopped()){
                    const {source,id,name,length,fringe}=winner
                    pick=pickHairStyle(measure,[{source,id,name,length,fringe}])
                    style={...pick,...await deps.selectedPreset(winner)}
                    path='library'
                  }
                }else comparison={skipped:'No installed preset'}
              }catch(e){
                if(e.name==='AbortError')throw e
                comparison={skipped:'Hair comparison unavailable'}
              }
            }
            if(!style&&measure?.confident&&hairCapable){
              const photoBangs=measure.fringe>=FRINGE
              pick=pickHairStyle(measure,(await deps.hairStyles()).filter(s=>photoBangs||s.fringe!==true))
              style=pick?.id?{...pick,...await deps.groomFor(pick)}:null
              if(style)path='library'
            }
            if(stopped())return {cancelled:true}
            const why=found.hair?.error?'hairstyle: hair model unavailable':!found.hair?'hairstyle: no hair mask':
              !hairCapable?'hairstyle: this character has no hair':
              !measure?.confident?'hairstyle: too little hair in view':!style?'hairstyle: '+(draftError?draftReason(draftError):'no installed style')+
              (pick?.download?' · '+pick.download.name+' matches · download it in Settings → Packages':''):null
            if(color||style)done(step,{color,style,measure,why,colorWhy,path,draftError,comparison})
            // Without a mask the hairstyle reason only repeats the colour's.
            else steps.push({step,skipped:colorWhy+(why&&mask?' · '+why:'')})
            continue
          }
          if(step.region==='nose'){
            // Optional, and only after a front face fit registered the photo. Any failure (no models, Companion
            // unreachable, a render or inference error) leaves the nose unchanged and the match goes on.
            if(!deps.nose||!facePlacement)continue
            // watch.progress drives the busy text; an Escape or edit during the fit ends it, and stopped() below
            // then cancels the whole match.
            const fit=await deps.nose(ctx,state,facePlacement.camera,photo.image,found.face,watch.progress)
              .catch(e=>({skipped:'nose fit failed: '+(e?.message||String(e))}))
            if(stopped())return {cancelled:true}
            if(fit?.dx)done(step,fit)
            // Silent unless the step asks to be named (a lost WebGL context, step.js).
            else steps.push({step,skipped:fit?.skipped??'no result',silent:!fit?.notice,report:fit})
            continue
          }
          if(step.region==='mouth'){
            // Optional dependency, and only after a front face fit registered
            // the photo; a mouth the shape fit already sized has no target.
            const target=faceTargets(found.face).mouthWidth
            if(!deps.mouth||!facePlacement||!target)continue
            // For the mouth picker: the width this fit starts from, and its target.
            mouthWidth={start:state.head.values?.mouthWidth??0,target}
            const fit=await deps.mouth(ctx,state,target,facePlacement.camera,watch.progress)
            if(stopped())return {cancelled:true}
            if(fit)done(step,fit.result)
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
            // The skin fit reads the photo as taken: no white balance. A sclera
            // reference could not tell a colour cast from pale-blue irises or
            // yellowed sclera, and balancing moved skin away from the photo.
            // Detected hands go with the face so the skin fit can leave them out;
            // a head crop (full-length photo) has its own frame, so not there.
            const data={...found.face,...(hidden?{browsHidden:true}:{}),...(found.hands?.length&&!found.face.crop?{hands:found.hands}:{})}
            const fit=await deps.appearance(ctx,withPhotoReference(state,pair),pair,data,step.mode,watch.progress)
            if(stopped())return {cancelled:true}
            // Freckles (the measure compares each spot with its own
            // surroundings), written only above threshold.
            const shot=found.face.photo
            const freckles=shot?.data?freckleLook(freckleScore(shot,found.face.points)):null
            done(step,{...fit,browsHidden:hidden,freckles})
            continue
          }
          const pair=headlessPair(photo.image,step.angle,step.face,{height:deps.bodyHeight(ctx)})
          const fit=await deps.compute(ctx,[pair],step.face,step.scope,
            {base:state,progress:watch.progress,visibleJoints:plan.visibleJoints,mouthAware:!!step.mouthAware,
            // Without a completed expression step, the pull belongs to the project.
            ...(step.face&&step.angle==='Front'?faceTargets(found.face,
              steps.some(s=>s.step.region==='expression'&&s.applied)):{}),
            ...(step.face?{}:{hands:found.hands?.length?found.hands:undefined})})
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
        }finally{deps.traceStage?.(step.region,state.head)}
      }
      const outside=outsidePaths(base,state,plan.allowedPaths,plan.deniedPaths)
      if(outside.length)return {error:'Photo match stopped: a fit changed '+outside.slice(0,3).join(', ')+
        (outside.length>3?' and '+(outside.length-3)+' more':'')+' outside the visible regions. Nothing was applied.'}
      // The mouth picker needs a front face fit's registration on a
      // near-frontal photo: its probes render from the same camera as the
      // width fit (undefined when the placement carries none, as the width
      // fit then uses). The match itself does not use any of this.
      const cam=facePlacement?.camera
      const mouthChoices=facePlacement&&found.face?.points&&Math.abs(cam?.yaw||0)<=MOUTH_PICKER_TURN&&Math.abs(cam?.pitch||0)<=MOUTH_PICKER_TURN?
        {camera:cam,photo:mouthGeometry(found.face.points),start:mouthWidth?.start??state.head.values?.mouthWidth??0,widthTarget:mouthWidth?.target??null}:null
      return {classified,plan,steps,changed:diffPaths(base,state),mouthChoices}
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
    // A library cut's wig must be on the studio before the edit draws it.
    const groom=applied.find(({step,applied:a})=>step.region==='hair'&&a.style)?.applied.style
    // Only when a wig is involved: a pack's, or an existing one being replaced.
    const wig=!!(groom&&(groom.item||original.attachments?.groom))
    const resync=()=>ctx.restoreAssets?.().catch(e=>ctx.error?.(e))
    // A previewed strand asset is stored only now, when the match commits.
    if(groom?.persist)await groom.persist()
    if(groom?.item)await deps.attachGroom(ctx,groom.item)
    if(ctx.s!==original){if(wig)await resync();return}
    let committed=false
    ctx.edit(s=>{
      for(const item of applied)applyStep(s,item)
      committed=true
    },'commit',{measure:body,resetFit:true,panel:true})
    // Bring the studio's wig back in line with whatever state now stands
    // (a removed attachment, or the old one after a reverted edit).
    if(wig)await resync()
    // A rigged character's identity guard reverts by replacing ctx.s.
    if(!committed||ctx.s!==original)return
  }
  ctx.notify(summary(run),false,TOAST_MS)
  // Offered after the commit, on the state it left; nothing runs until opened.
  if(run.mouthChoices&&ctx.dom?.mouthPicker)ctx.dom.mouthPicker.offer({...run.mouthChoices,state:structuredClone(ctx.s)})
  return run
}
