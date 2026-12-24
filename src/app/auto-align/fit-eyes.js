import {blendshapesOf,expressionFromBlendshapes} from '../match-image/expression.js'
import {frontProbe} from './fit-iris.js'
import {irisMotionGuard} from './iris-height.js'
import {sliders,adjusted,protectedPoints} from '../../precision/solve/parameters.js'
import {eyeProfile,betterTint,betterShape,needsShape} from '../match-image/eyes.js'

// Refine only the two local redness terms and two lid margins, after the
// normal skin fit. The original match is always a candidate.
export async function fitEyes(ctx,state,face,camera,progress,mode='both'){
  if(Math.abs(camera?.yaw||0)>15||Math.abs(camera?.pitch||0)>15)return
  const photo=eyeProfile(face)
  if(!photo)return
  const {look,head}=state
  const probe=frontProbe(ctx,state,camera,true,true)
  const trials=[]
  async function read(candidate,settings){
    await progress('Checking eyelids',true)
    const eyes=eyeProfile(await probe.readState(candidate))
    trials.push({settings,eyes})
    return eyes
  }
  try{
    let current=state
    const initial=await read(state,{})
    if(!initial)return
    let best=initial,tint,anatomy
    if(mode!=='shape'&&photo.concat(initial).every(e=>e.rim!=null)){
      const a=look.skinEyeRed??0,b=look.skinLidRed??0
      const seen=new Set([[a,b].join()])
      for(const pair of [[0,0],[a,0],[0,b],[a,Math.round(b/2)]]){
        if(seen.has(pair.join()))continue
        seen.add(pair.join())
        const change={skinEyeRed:pair[0],skinLidRed:pair[1]}
        const candidate={...state,look:{...look,...change}}
        const eyes=await read(candidate,change)
        if(betterTint(photo,initial,eyes)&&betterTint(photo,best,eyes)){
          current=candidate;best=eyes;tint=change
        }
      }
    }
    const baseline=best,smile=expressionFromBlendshapes(blendshapesOf(face))?.smile
    if(mode!=='tint'&&needsShape(photo,baseline,smile)&&
      !protectedPoints(ctx.body.head,head).length){
      const controls=sliders(head)
      const params=['lidUpper','lidLower'].map(k=>controls.find(p=>p.key===k))
      // About half a millimetre on a 30 mm eye. A translation of both
      // lids can cover the upper iris without closing a narrow opening.
      if(params.every(Boolean)){
        for(const delta of [[-25,0],[0,35],[-25,35],[-25,-35]]){
          if(delta.some((v,i)=>v<params[i].lo||v>params[i].hi))continue
          const candidate={...current,head:adjusted(head,params,delta)}
          const eyes=await read(candidate,{delta})
          if(betterShape(photo,baseline,eyes)&&betterShape(photo,best,eyes)){
            best=eyes
            anatomy=candidate.head.anatomy
          }
        }
        if(anatomy&&!await irisMotionGuard(ctx.body,head,progress)({...head,anatomy}))anatomy=undefined
      }
    }
    return {anatomy,tint,trials}
  }finally{probe.dispose()}
}
