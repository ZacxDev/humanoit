import {SRGBColorSpace,Vector3,WebGLRenderTarget} from 'three'
import {cameraForReference} from '../reference-camera.js'
import {adjusted,sliders} from '../../precision/solve/parameters.js'
import {detect} from './detect.js'
import {irisFractions,refineIris} from './iris-height.js'
import {eyeOpening,mouthSpan,chooseSmileScale} from './eye-open.js'
import {chooseMouthWidth} from '../match-image/mouth.js'
import {chooseMouthState,mouthAppearance,mouthGeometry,stateScore} from '../match-image/mouth-state.js'

// Render the model from the reference camera and run the photo's face
// detector on it: the same detector on both images includes corneal
// refraction and actual lid/lash occlusion. Shared by the iris and eye
// opening fits. Call dispose() when done.
export function frontProbe(ctx,state,camera){
  const {renderer,figure,scene}=ctx.stage
  const w=640,h=768
  const view=cameraForReference()('Front',camera,w,h,w/.20,w/2,h/2)
  const model=ctx.fitIdentity(false,state)
  const center=new Vector3().fromArray(model.joints,ctx.body.jointNames.indexOf('head')*3)
  center.y+=.052;center.z+=.024
  view.position.add(center).add(figure.group.position)
  view.updateMatrixWorld()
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
        renderer.render(scene,view)
      }while(!drawn++)
      renderer.readRenderTargetPixels(surface,0,0,w,h,buf)
    }finally{renderer.setRenderTarget(prev)}
    for(let i=0;i<h;i++)frame.data.set(buf.subarray(4*w*i,4*w*(i+1)),4*w*(h-1-i))
    g.putImageData(frame,0,0)
    return detect(canvas,true)
  }
  return {model,read,dispose:()=>surface.dispose()}
}

// Sample the final camera after registration.
export async function fitIris(ctx,state,target,camera,valid,progress){
  const param=sliders(state.head).find(p=>p.key==='irisHeight')
  if(!param||Math.abs(camera?.yaw||0)>15||Math.abs(camera?.pitch||0)>15)return
  const probe=frontProbe(ctx,state,camera)
  const change=d=>({...state,head:adjusted(state.head,[param],[d])})
  try{
    await progress('Measuring iris position',true)
    const before=irisFractions(await probe.read(probe.model))
    if(!before)return
    const result=await refineIris(target,before,param,async d=>{
      await progress('Fitting iris position',true)
      const candidate=change(d),m=ctx.fitIdentity(false,candidate)
      if(valid(candidate,m))return irisFractions(await probe.read(m))
    })
    if(result)return {state:change(result.delta),result}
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
  const probe=frontProbe(ctx,state,camera)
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
async function readMouth(ctx,probe,state,c,parse){
  const r=await probe.read(ctx.fitIdentity(false,posed(state,c)))
  return r?.error?null:{appearance:mouthAppearance(r.photo,r.points,parse),geometry:mouthGeometry(r.points)}
}
export async function fitMouthState(ctx,state,target,camera,progress,parse){
  if(!target||!state.head||Math.abs(camera?.yaw||0)>15||Math.abs(camera?.pitch||0)>15)return
  const probe=frontProbe(ctx,state,camera)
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
  const probe=frontProbe(ctx,state,camera)
  try{
    await progress('Checking the mouth',true)
    const base=await readMouth(ctx,probe,state,baseline,parse),pick=await readMouth(ctx,probe,state,chosen,parse)
    if(!base?.appearance||!base.geometry||!pick?.appearance)return {keep:false,chosen:null,baseline:null}
    const a=stateScore(target,pick,base),b=stateScore(target,base,base)
    return {keep:a!=null&&a<b,chosen:a,baseline:b}
  }finally{probe.dispose()}
}
