import {SRGBColorSpace,WebGLRenderTarget} from 'three'
import {mouthRect,contactColumns,sideContacts} from './mouth-masks.js'
import {mouthGeometry} from '../match-image/mouth-poses.js'
import {probeView} from './probe-view.js'
import {keepFrame} from '../../studio/stage.js'
import {adjusted,sliders} from '../../precision/solve/parameters.js'
import {detect} from './detect.js'
import {irisPositions,refineIris,inwardError,refineSpacing,irisMotionGuard} from './iris-height.js'
import {eyeOpening,mouthSpan} from './eye-open.js'
import {corners,fitSmile} from '../match-image/smile.js'
import {chooseMouthWidth} from '../match-image/mouth.js'

// Render the model from the reference camera and run the photo's face
// detector on it: the same detector on both images includes corneal
// refraction and actual lid/lash occlusion. Shared by the iris and eye
// opening fits. Call dispose() when done. freshShadows (including mouth width):
// redraw the shadow map for every render rather than reuse the last
// one. Picker probes use a separate shadow target. Other fresh reads
// leave the shared map marked stale for the viewport. isolate (the mouth
// picker, which probes beside the live editor): the pose backend reuses its
// output buffers, so a probe's fit overwrites the live model's arrays and a
// probe render leaves the shared figure posed. Every isolated fit and render
// keeps a copy of the live model's arrays, and afterwards writes them back,
// restores ctx.activeFile and puts the figure back to the model and look the
// stage last drew (stage.model, stage.pipeline.look; no render), all in one
// synchronous step; nothing outside the probe can see a probe pose. Each isolated read draws twice, as a first read
// does.
export function frontProbe(ctx,state,camera,freshShadows=false,isolate=false,{privateShadow=false}={}){
  const {renderer,figure,scene}=ctx.stage
  const w=640,h=768
  function hold(fn){
    if(!isolate)return fn()
    const live=ctx.model,active=ctx.activeFile,save=live?keepFrame(live):null
    try{return fn()}
    finally{
      ctx.activeFile=active
      if(live){
        for(const k of Object.keys(live))if(ArrayBuffer.isView(live[k]))live[k].set(save[k])
        if(live.skin)for(const k of Object.keys(live.skin))live.skin[k].set(save.skin[k])
      }
      const shown=ctx.stage.model
      if(shown)figure.update(shown,ctx.stage.pipeline.look)
    }
  }
  const model=isolate?hold(()=>keepFrame(ctx.fitIdentity(false,state))):ctx.fitIdentity(false,state)
  const view=probeView(ctx,model,camera,w,h)
  const surface=new WebGLRenderTarget(w,h,{colorSpace:SRGBColorSpace,samples:4})
  const canvas=Object.assign(document.createElement('canvas'),{width:w,height:h})
  const g=canvas.getContext('2d'),frame=g.createImageData(w,h),buf=new Uint8Array(w*h*4)
  // The first frame a probe draws shows the figure as the viewport last left
  // it, not `m`: measured on 5 photo-match probes, the first read of a probe
  // had the previous expression/head (harris: mouth span 0.593 on every first
  // read, 0.789 on the next read of the same model). Draw it twice.
  let drawn=0
  const look={...state.look,shade:'studio'}
  // The renderer dirty bit is shared across scenes. An intervening draw
  // can consume it before Capture. Give isolated probes their own key-light
  // depth texture, including its shadow camera, just like the Side reference.
  let shadow,sourceShadow
  // Renders m into the probe canvas (synchronous).
  function draw(m){
    const prev=renderer.getRenderTarget()
    const key=privateShadow&&ctx.stage.light?.activeKey
    const live=key?.shadow,pending=renderer.shadowMap?.needsUpdate
    try{
      if(live){
        if(live!==sourceShadow){
          shadow?.dispose()
          shadow=live.clone()
          sourceShadow=live
        }else shadow.copy(live)
        key.shadow=shadow
      }
      do{
        figure.update(m,look)
        renderer.setRenderTarget(surface)
        renderer.clear()
        if(live)shadow.needsUpdate=true
        if(freshShadows&&renderer.shadowMap)renderer.shadowMap.needsUpdate=true
        renderer.render(scene,view)
      }while(!drawn++||isolate&&drawn%2)
      renderer.readRenderTargetPixels(surface,0,0,w,h,buf)
    }finally{
      if(live)key.shadow=live
      if(freshShadows&&renderer.shadowMap)renderer.shadowMap.needsUpdate=live?pending:true
      renderer.setRenderTarget(prev)
    }
    for(let i=0;i<h;i++)frame.data.set(buf.subarray(4*w*i,4*w*(i+1)),4*w*(h-1-i))
    g.putImageData(frame,0,0)
  }
  async function read(m){
    draw(m)
    return detect(canvas,true)
  }
  // Fits s and reads its render: isolated when the probe is.
  function readState(s){
    hold(()=>draw(ctx.fitIdentity(false,s)))
    return detect(canvas,true)
  }
  // Poses the figure as s for fn() alone (isolated probes).
  const posed=(s,fn)=>hold(()=>{const m=ctx.fitIdentity(false,s);figure.update(m,look);return fn(m)})
  return {model,read,readState,posed,canvas,view,dispose(){shadow?.dispose();surface.dispose()}}
}

// Sample the final camera after registration: iris height, then (on a
// frontal camera) pupil spacing, each kept only if the motion guard accepts it.
export async function fitIris(ctx,state,target,camera,valid,progress,baseline=state.head){
  const params=sliders(state.head)
  const param=params.find(p=>p.key==='irisHeight')
  if(!param||Math.abs(camera?.yaw||0)>15||Math.abs(camera?.pitch||0)>15)return
  const probe=frontProbe(ctx,state,camera)
  const read=async m=>irisPositions(await probe.read(m))
  const change=(s,p,d)=>({...s,head:adjusted(s.head,[p],[d])})
  try{
    await progress('Measuring iris position',true)
    const before=await read(probe.model)
    if(!before)return
    const trials=new Map()
    const result=await refineIris(target.height,before.height,param,async d=>{
      await progress('Fitting iris position',true)
      const candidate=change(state,param,d),m=ctx.fitIdentity(false,candidate)
      if(!valid(candidate,m))return
      const row=await read(m)
      trials.set(d,row)
      return row?.height
    })
    const fitted=result?change(state,param,result.delta):state
    const sample=result?trials.get(result.delta):before
    const globe=params.find(p=>p.key==='globeOut')
    const frontal=Math.abs(camera?.yaw||0)<=6&&Math.abs(camera?.pitch||0)<=8
    const spacing=frontal?await refineSpacing(target,sample,globe,async d=>{
      await progress('Checking pupil spacing',true)
      const candidate=change(fitted,globe,d),m=ctx.fitIdentity(false,candidate)
      if(!valid(candidate,m))return
      return read(m)
    }):undefined
    const safe=irisMotionGuard(ctx.body,baseline,progress)
    if(spacing){
      const candidate=change(fitted,globe,spacing.delta)
      if(await safe(candidate.head))return {state:candidate,result,spacing,inward:spacing.after}
    }
    if(result&&await safe(fitted.head))
      return {state:fitted,result,inward:inwardError(target,sample),motionRejected:!!spacing}
    return {state,inward:inwardError(target,before),motionRejected:!!(result||spacing)}
  }finally{probe.dispose()}
}

// Same isolated camera for both sides and any width correction.
export async function fitSmileScale(ctx,state,target,camera,progress,trace){
  if(!target.smileTarget||Math.abs(camera?.yaw||0)>15||Math.abs(camera?.pitch||0)>15)return
  const {head}=state,smile=head.expression?.smile??0
  // Custom style adds pull/lift again after raw controls. Do not stack
  // this stock-head calibration on a manually styled mouth.
  const style=head.smileStyle
  if(style?.curve||style?.asymmetry||style?.gumExposure)return
  if(Object.keys(head.rawExpression??{}).some(k=>/^(CTRL_expressions\.)?mouthCorner/.test(k)))return
  const pose=([mouthCornerUpL,mouthCornerUpR],pull)=>({...state,head:{...head,
    expression:pull===smile?head.expression:{...head.expression,smile:pull},
    rawExpression:{...head.rawExpression,mouthCornerUpL,mouthCornerUpR}}})
  const probe=frontProbe(ctx,state,camera,true,true)
  try{
    const best=await fitSmile({...target.smileTarget,open:target.open,mouth:target.mouth},smile,async (lift,pull)=>{
      await progress('Matching smile corners',true)
      const candidate=pose(lift,pull),r=await probe.readState(candidate)
      const c=!r?.error&&corners(r)
      const reading=c?{...c,lift,open:eyeOpening(r.points),mouth:mouthSpan(r.points)}:null
      if(trace)probe.posed(candidate,m=>trace.trial(smile?pull/smile:1,pull,r,reading,ctx,m,probe.view,candidate.head))
      return reading
    })
    trace?.selected(best?.scale??1,{...target,lift:best?.lift})
    if(best&&(best.scale!==1||best.lift.some(Boolean)))return {state:pose(best.lift,best.pull),result:best}
  }finally{probe.dispose()}
}

// The automatic fit and the picker use the same slider search. Only
// the picker reuses readings from a live, isolated preparation.
async function widthFit(state,target,readSpan){
  const at=mouthWidth=>({...state,head:{...state.head,values:{...state.head.values,mouthWidth}}})
  const result=await chooseMouthWidth(target,state.head.values?.mouthWidth??0,v=>readSpan(at(v)))
  if(result)return {state:at(result.value),result}
}

export async function fitMouthWidth(ctx,state,target,camera,progress){
  if(!(target>0)||!state.head)return
  const probe=frontProbe(ctx,state,camera,true)
  try{
    return await widthFit(state,target,async candidate=>{
      await progress('Matching the mouth width',true)
      const r=await probe.readState(candidate)
      return r?.error?null:mouthSpan(r.points)
    })
  }finally{probe.dispose()}
}

// The mouth picker's probe (match-image/mouth-picker.js), from the front
// probe camera with fresh shadows: a pose's detector geometry and its 3D
// incisor-to-lip contact, and a small render of a state cropped to the mouth.
// No face parser. Isolated (frontProbe): the live model and figure are
// never left posed. Call dispose() when done.
export const THUMB={w:132,h:88,span:2.2,background:'#3b3d4a'}
const posed=(s,c)=>({...s,head:{...s.head,expression:{...c.expression},rawExpression:{...c.raw}}})
export function pickerProbe(ctx,state,camera){
  return frontProbe(ctx,state,camera,true,true,{privateShadow:true})
}
export function mouthChoiceProbe(ctx,state,camera){
  const probe=pickerProbe(ctx,state,camera)
  // A preparation has one fitted identity, look and camera. Only these
  // three inputs vary. Cache spans and side counts, plus the last detector read
  // while its matching RGB frame is still in the probe canvas.
  const spans=new Map(),masks=new Map()
  const key=s=>JSON.stringify([s.head.values?.mouthWidth??0,s.head.expression,s.head.rawExpression])
  let last
  async function frame(s){
    const id=key(s)
    if(last?.id===id)return last.read
    last=null
    const read=await probe.readState(s)
    if(read&&!read.error){
      last={id,read}
      const span=mouthSpan(read.points)
      if(span>0)spans.set(id,span)
    }
    return read
  }
  return {
    async width(s,target,stop){
      const fit=await widthFit(s,target,async candidate=>{
        stop()
        const id=key(candidate)
        if(!spans.has(id))await frame(candidate)
        return spans.get(id)??null
      })
      return fit?.result.value??null
    },
    // CPU-only depth read, with the same synchronous isolation as RGB.
    side(s){
      // Both searches use the same closed reference at the starting width.
      const id=key(s)
      if(!masks.has(id))masks.set(id,probe.posed(s,()=>sideContacts(ctx.stage.figure,probe,ctx.body.head)))
      return masks.get(id)
    },
    // {geometry, contact:{paired, touching}} (mouth-masks.js), or null.
    async contact(c,s=state){
      const r=await frame(posed(s,c))
      if(!r||r.error)return null
      probe.mouthRect??=mouthRect(r.points,probe.canvas.width,probe.canvas.height)
      // The masks read the figure's surfaces: posed as c only while they do.
      return {geometry:mouthGeometry(r.points),contact:probe.posed(posed(s,c),()=>contactColumns(ctx.stage.figure,probe))}
    },
    // s: a whole state (pose and width written). Crops THUMB.span corner
    // spans around the mouth, in the thumbnail's aspect, inside the frame.
    async thumbnail(s){
      const r=await frame(s)
      const a=r?.points?.[61],b=r?.points?.[291]
      if(!a||!b)return null
      // Points are in the probe canvas's own frame (detect.js undoes a retry's mirror).
      const {width,height}=probe.canvas
      const cx=width/2+(a.x+b.x)/2*height,cy=height/2-(a.y+b.y)/2*height
      const w=Math.min(width,THUMB.span*height*Math.hypot(a.x-b.x,a.y-b.y)),hh=Math.min(height,w*THUMB.h/THUMB.w)
      const x0=Math.max(0,Math.min(width-w,cx-w/2)),y0=Math.max(0,Math.min(height-hh,cy-hh/2))
      const out=Object.assign(document.createElement('canvas'),{width:THUMB.w,height:THUMB.h})
      const g=out.getContext('2d')
      // The render's background is transparent: show it as a dark grey, not JPEG black.
      g.fillStyle=THUMB.background;g.fillRect(0,0,THUMB.w,THUMB.h)
      g.drawImage(probe.canvas,x0,y0,w,hh,0,0,THUMB.w,THUMB.h)
      return out.toDataURL('image/jpeg',.9)
    },
    dispose:()=>probe.dispose()
  }
}
