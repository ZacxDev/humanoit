import {Vector3} from 'three'
import {frontProbe} from '../../../src/app/auto-align/fit-iris.js'
import {applyAppearance} from '../../../src/app/appearance/apply.js'
import {landmarks,spans,tint} from './parity.js'

export function pathDeps(defaults,record,getCamera){
  const {arm,legacy}=record
  return {
    ...(legacy?{mouth:(...args)=>defaults.mouth(...args,false),nose:(...args)=>defaults.nose(...args,false)}:{}),
    async appearance(ctx,state,pair,data,mode,progress){
      const fit=await defaults.appearance(ctx,state,pair,data,mode,progress)
      if(mode!=='all')return fit
      const preview=applyAppearance({...state},fit)
      record.tint=tint(preview.look.skinLidRed)
      if(arm==='A')return fit
      const probe=frontProbe(ctx,preview,getCamera(),true,true)
      try{
        const candidate={...preview,head:{...preview.head,expression:{...preview.head.expression,smile:1}}}
        const detected=await probe.readState(candidate)
        record.probed=true
        record.probeError=detected?.error??null
      }finally{probe.dispose()}
      if(arm!=='D')return fit
      return {...fit,state:{...fit.state,look:{...preview.look,skinLidRed:record.tint}},
        info:{...fit.info,skin:{...fit.info.skin,changed:1}}}
    }
  }
}

export async function controls(state){
  const names=['head','look','angles','pose','targets','digits','detail','fitTargets']
  const out={}
  for(const k of names){
    const bytes=new TextEncoder().encode(JSON.stringify(state[k]??null))
    const hash=await crypto.subtle.digest('SHA-256',bytes)
    out[k]=Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('')
  }
  return {...out,groom:state.attachments?.groom?.id??null,width:state.head?.values?.mouthWidth??0}
}

export function meshSpans(ctx,model,view){
  const {head,anchor}=ctx.body
  const world=ctx.stage.figure.mesh.matrixWorld
  const ids=landmarks(v=>head.mirrorVertex(v))
  const posed={},neutral={}
  for(const [i,v] of Object.entries(ids)){
    const p=new Vector3().fromArray(model.positions,v*3).applyMatrix4(world).project(view)
    posed[i]={x:p.x*320,y:p.y*384}
  }
  const rest=head.apply({positions:anchor},{...ctx.s.head,expression:{},rawExpression:{}}).head.anchor
  for(const [i,v] of Object.entries(ids))neutral[i]=new Vector3().fromArray(rest,v*3).multiplyScalar(1000)
  return {neutralMM:spans(neutral),posedPx:spans(posed),camera:view.projectionMatrix.clone().multiply(view.matrixWorldInverse).toArray()}
}
