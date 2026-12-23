import {SRGBColorSpace,WebGLRenderTarget} from 'three'
import {mouthRect,touchingColumns,contactColumns} from './mouth-masks.js'
import {probeView} from './probe-view.js'
import {adjusted,sliders} from '../../precision/solve/parameters.js'
import {detect} from './detect.js'
import {irisPositions,refineIris,inwardError,refineSpacing,irisMotionGuard} from './iris-height.js'
import {eyeOpening,mouthSpan,chooseSmileScale} from './eye-open.js'
import {chooseMouthWidth} from '../match-image/mouth.js'
import {chooseMouthState,mouthAppearance,mouthGeometry,stateScore,readsAsBite} from '../match-image/mouth-state.js'

// Render the model from the reference camera and run the photo's face
// detector on it: the same detector on both images includes corneal
// refraction and actual lid/lash occlusion. Shared by the iris and eye
// opening fits. Call dispose() when done.
export function frontProbe(ctx,state,camera,freshShadows=false){
  const {renderer,figure,scene}=ctx.stage
  const w=640,h=768
  const model=ctx.fitIdentity(false,state)
  const view=probeView(ctx,model,camera,w,h)
  const surface=new WebGLRenderTarget(w,h,{colorSpace:SRGBColorSpace,samples:4})
  const canvas=Object.assign(document.createElement('canvas'),{width:w,height:h})
  const g=canvas.getContext('2d'),frame=g.createImageData(w,h),buf=new Uint8Array(w*h*4)
  // The first frame a probe draws shows the figure as the viewport last left
  // it, not `m`: measured on 5 photo-match probes, the first read of a probe
  // had the previous expression/head (harris: mouth span 0.593 on every first
  // read, 0.789 on the next read of the same model). Draw it twice.
  let drawn=0
  async function read(m){
    const prev=renderer.getRenderTarget()
    try{
      do{
        figure.update(m,{...state.look,shade:'studio'})
        renderer.setRenderTarget(surface)
        renderer.clear()
        if(freshShadows&&renderer.shadowMap)renderer.shadowMap.needsUpdate=true
        renderer.render(scene,view)
      }while(!drawn++)
      renderer.readRenderTargetPixels(surface,0,0,w,h,buf)
    }finally{
      renderer.setRenderTarget(prev)
      // The shared shadow map now belongs to a temporary pose.
      if(freshShadows&&renderer.shadowMap)renderer.shadowMap.needsUpdate=true
    }
    for(let i=0;i<h;i++)frame.data.set(buf.subarray(4*w*i,4*w*(i+1)),4*w*(h-1-i))
    g.putImageData(frame,0,0)
    return detect(canvas,true)
  }
  return {model,read,canvas,view,dispose:()=>surface.dispose()}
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

// Photo match: scale the applied smile so the render's eyes and mouth match
// the photo's as the detector sees them (see chooseSmileScale).
export async function fitSmileScale(ctx,state,target,camera,progress){
  const smile=state.head?.expression?.smile
  if(!(smile>0)||Math.abs(camera?.yaw||0)>15||Math.abs(camera?.pitch||0)>15)return
  const probe=frontProbe(ctx,state,camera)
  const scaled=k=>({...state,head:{...state.head,expression:{...state.head.expression,smile:+(smile*k).toFixed(2)}}})
  try{
    const result=await chooseSmileScale(target,async k=>{
      await progress('Matching the smile',true)
      const r=await probe.read(ctx.fitIdentity(false,scaled(k)))
      return r?.error?null:{open:eyeOpening(r.points),mouth:mouthSpan(r.points)}
    })
    if(result)return {state:scaled(result.scale),result}
  }finally{probe.dispose()}
}

// Photo match: the mouthWidth slider whose render shows the photo's mouth
// span to the same detector (see match-image/mouth.js). Run on the state
// with its matched look; returns {state, result} or nothing.
export async function fitMouthWidth(ctx,state,target,camera,progress){
  if(!(target>0)||!state.head)return
  const probe=frontProbe(ctx,state,camera,true)
  const at=v=>({...state,head:{...state.head,values:{...state.head.values,mouthWidth:v}}})
  try{
    const result=await chooseMouthWidth(target,state.head.values?.mouthWidth??0,async v=>{
      await progress('Matching the mouth width',true)
      const r=await probe.read(ctx.fitIdentity(false,at(v)))
      return r?.error?null:mouthSpan(r.points)
    })
    if(result)return {state:at(result.value),result}
  }finally{probe.dispose()}
}

// Photo match: the mouth state (closed, upper teeth, bite, open) whose render
// looks like the photo's mouth to the same detector and face parser (see
// match-image/mouth-state.js). target: the photo's mouthAppearance; parse:
// the face parser (mouth-parser.js) both are read with. Returns
// the chooser's result (kept: 'baseline' or a state) or nothing.
const posed=(state,c)=>({...state,head:{...state.head,expression:{...c.expression},rawExpression:{...c.raw}}})
// A bite probe also carries `touching`: the columns where a posed upper
// incisor meets the lower lip in a depth-tested CPU pass (mouth-masks.js).
async function readMouth(ctx,probe,state,c,parse){
  const r=await probe.read(ctx.fitIdentity(false,posed(state,c)))
  if(!r||r.error)return null
  probe.mouthRect??=mouthRect(r.points,probe.canvas.width,probe.canvas.height)
  const appearance=mouthAppearance(r.photo,r.points,parse)
  if(appearance&&c.name?.startsWith('bite'))appearance.touching=touchingColumns(ctx.stage.figure,probe)
  return {appearance,geometry:mouthGeometry(r.points)}
}
export async function fitMouthState(ctx,state,target,camera,progress,parse){
  if(!target||!state.head||Math.abs(camera?.yaw||0)>15||Math.abs(camera?.pitch||0)>15)return
  const probe=frontProbe(ctx,state,camera,true)
  try{
    return await chooseMouthState(target,state.head.expression??{},async c=>{
      await progress('Matching the mouth',true)
      return readMouth(ctx,probe,state,c,parse)
    })
  }finally{probe.dispose()}
}

// After the mouth width changed: score the chosen state and the baseline
// again on the new width. Returns {keep, chosen, baseline} scores.
export async function recheckMouthState(ctx,state,target,camera,chosen,baseline,progress,parse){
  const probe=frontProbe(ctx,state,camera,true)
  try{
    await progress('Checking the mouth',true)
    const base=await readMouth(ctx,probe,state,baseline,parse),pick=await readMouth(ctx,probe,state,chosen,parse)
    if(!base?.appearance||!base.geometry||!pick?.appearance)return {keep:false,chosen:null,baseline:null}
    const a=stateScore(target,pick,base),b=stateScore(target,base,base)
    // Every state, the bite included, stays only while it still beats the
    // baseline at the new width.
    const contact=!chosen.name.startsWith('bite')||readsAsBite(pick.appearance)
    return {keep:contact&&a!=null&&a<b,chosen:a,baseline:b,reads:{chosen:pick,baseline:base}}
  }finally{probe.dispose()}
}

// The mouth picker's probe (match-image/mouth-picker.js): the chooser's
// read of a candidate pose on `state`, and a small render of a pose cropped
// to the mouth, both from the front probe camera. Call dispose() when done.
export const THUMB={w:132,h:88,span:2.2,background:'#3b3d4a'}
export function mouthChoiceProbe(ctx,state,camera,parse){
  const probe=frontProbe(ctx,state,camera,true)
  return {
    // s: the state to pose c on (its width may differ from `state`'s).
    measure:(c,s=state)=>readMouth(ctx,probe,s,c,parse),
    // Without the face parser: the detector's geometry and the 3D incisor-
    // to-lip contact columns ({paired, touching}, mouth-masks.js).
    async contact(c,s=state){
      const r=await probe.read(ctx.fitIdentity(false,posed(s,c)))
      if(!r||r.error)return null
      probe.mouthRect??=mouthRect(r.points,probe.canvas.width,probe.canvas.height)
      // The masks read the shared figure as this render posed it.
      return {geometry:mouthGeometry(r.points),contact:contactColumns(ctx.stage.figure,probe)}
    },
    // s: a whole state (the pose and width already written). Crops THUMB.span
    // corner spans around the mouth's centre, in the thumbnail's aspect.
    async thumbnail(s){
      const r=await probe.read(ctx.fitIdentity(false,s))
      const a=r?.points?.[61],b=r?.points?.[291]
      if(!a||!b)return null
      // Points are in the probe canvas's own frame (detect.js undoes a retry's mirror).
      const {width,height}=probe.canvas
      const cx=width/2+(a.x+b.x)/2*height,cy=height/2-(a.y+b.y)/2*height
      const w=Math.min(width,THUMB.span*height*Math.hypot(a.x-b.x,a.y-b.y)),hh=Math.min(height,w*THUMB.h/THUMB.w)
      // Keep the crop inside the probe frame rather than centred on the mouth.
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
