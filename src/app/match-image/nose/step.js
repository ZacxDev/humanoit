// The photo match's nose fit (claudedocs/plan-match-nose-fit.md): after the front face fit, fit noseWidth,
// noseLength and tipAngle so the networks read the same nose measures on a render of the character as on the photo.
// wingFlare stays at the look's value (its slider stays manual). Returns {dx, ...report} for match-image/index.js to apply, or {skipped: reason}. Never throws for a
// missing model, an unreachable Companion or a failed render: the match continues with the nose unchanged.
import {fitNose,MAX_EVALUATIONS} from './fitter.js'
import {noseParams} from './apply.js'
import {readPhoto,readView,createNet,faceBox,MODELS} from './reader.js'
import {noseProbe,toFrame} from './probe.js'
import {POINTS,noseMeasures,inSteps} from './points.js'
import {adjusted,protectedPoints,displaced,motionGuard} from '../../../precision/solve/parameters.js'
import {folded} from '../../../precision/solve/step.js'

const lostRender=why=>({skipped:'3D view lost during the fit ('+why+')',notice:true})

export const MAX_SIDE=2048 // the photo is read at its own resolution, capped on the long side

export function imagePixels(image,maxSide=MAX_SIDE){
  const w0=image.naturalWidth||image.width,h0=image.naturalHeight||image.height
  const k=Math.min(1,maxSide/Math.max(w0,h0)),w=Math.max(1,Math.round(w0*k)),h=Math.max(1,Math.round(h0*k))
  const canvas=Object.assign(document.createElement('canvas'),{width:w,height:h})
  const g=canvas.getContext('2d',{willReadFrequently:true})
  g.drawImage(image,0,0,w,h)
  return {rgba:g.getImageData(0,0,w,h).data,w,h}
}

// deps: installed(ids) -> boolean without reading bytes (modelsInstalled), bytesOf(id) -> Uint8Array or null
// (installedModelBytes), progress (the match's busy text and Escape,
// auto-align/progress.js; it throws an AbortError when cancelled), net / runtime (tests), pixels(image), now().
export async function fitNoseToPhoto(ctx,state,camera,image,face,deps){
  const now=deps.now??(()=>performance.now())
  const ms={models:0,photo:0,chin:0,renders:0,reads:0,total:0},t0=now()
  if(!face?.points?.length)return {skipped:'no face'}
  if(face.crop)return {skipped:'face too small'}
  const nose=noseParams(state.head)
  if(!nose)return {skipped:'no nose sliders'}
  const progress=deps.progress??(async()=>{})
  let net=deps.net,own=false
  // Say "Loading" only for models that are there; the check reads no bytes, so Escape still precedes every read.
  if(!net&&deps.installed&&!await deps.installed(MODELS))return {skipped:'nose models not installed'}
  await progress('Loading the nose models',true)
  if(!net){
    const bytes={}
    for(const id of MODELS){
      bytes[id]=await deps.bytesOf(id)
      if(!bytes[id])return {skipped:'nose models not installed'}
    }
    net=await createNet(id=>bytes[id],deps.runtime);own=true
  }
  ms.models=now()-t0
  const probe=deps.probe?deps.probe(ctx,state,camera):noseProbe(ctx,state,camera,deps.freshShadows)
  try{
    await progress('Reading the photo\'s nose',true)
    let t=now()
    const photo=(deps.pixels??imagePixels)(image)
    // detect.js reports a mirrored retry with x negated; the pixels are the photo as given.
    const points=face.retry?face.points.map(p=>({...p,x:-p.x})):face.points
    const target=(await readPhoto(net,photo,faceBox(points,photo.w/photo.h,photo.h))).reading
    ms.photo=now()-t
    // Protections, anchored at the face fit's result (auto-align/controls.js faceControls valid).
    const rig=ctx.body.head
    const start=ctx.fitIdentity(false,state).head.anchor.slice()
    const pins=protectedPoints(rig,state.head),safe=motionGuard(rig,ctx.body,state.head,true)
    const candidate=x=>({...state,head:adjusted(state.head,nose.params,x.map((v,i)=>v-nose.x0[i]))})
    const valid=x=>{
      const s=candidate(x),anchor=ctx.fitIdentity(false,s).head.anchor
      return !pins.some(i=>displaced(start,anchor,i))&&!folded(ctx.body.triangles,start,anchor)&&safe(s.head)
    }
    // The chin does not move with the nose sliders: read it once, on the start state's native chin view.
    await progress('Fitting the nose shape',true)
    t=now()
    const chinView=await probe.render(ctx.fitIdentity(false,state),'chin')
    const chin=toFrame(await readView(net,chinView,'chin'),chinView.square)[POINTS.chin]
    ms.chin=now()-t
    const cache=new Map()
    let renders=0
    const evaluate=async xs=>{
      const out=[]
      for(const x of xs){
        const key=x.join()
        if(!cache.has(key)){
          await progress('Fitting the nose shape · '+(++renders)+'/'+MAX_EVALUATIONS,true)
          let a=now()
          const view=await probe.render(ctx.fitIdentity(false,candidate(x)),'nose')
          ms.renders+=now()-a;a=now()
          const p=toFrame(await readView(net,view,'nose'),view.square)
          ms.reads+=now()-a
          p[POINTS.chin]=chin
          cache.set(key,inSteps(noseMeasures(p)))
        }
        out.push(cache.get(key))
      }
      return out
    }
    const {x,log}=await fitNose(evaluate,valid,target,nose.x0)
    ms.total=now()-t0
    const dx=x.map((v,i)=>v-nose.x0[i])
    const report={start:nose.x0,x,target,final:(await evaluate([x]))[0],evaluations:log.evaluations,stop:log.stop,
      iterations:log.iterations.length,ms:Object.fromEntries(Object.entries(ms).map(([k,v])=>[k,Math.round(v)]))}
    // A loss after the last render still leaves the fit's frames in doubt.
    if(probe.lost?.())return lostRender('WebGL context lost')
    if(dx.every(v=>!v))return {skipped:'nose unchanged',...report}
    return {dx,...report}
  }catch(e){
    // A lost context or a blank frame (probe.js): stale or black frames must not
    // steer the fit. The nose stays as it was, the rest of the match commits, and
    // the toast says so (notice).
    if(e?.name==='RenderLost')return lostRender(e.message)
    throw e
  }finally{
    probe.dispose()
    if(own)await net.release?.()
  }
}
