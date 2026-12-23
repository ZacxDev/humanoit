// Called only after the ordinary match and final evaluation render. Replay
// the recorded recipes from the same checkpoint on one fixed probe camera.
import {frontProbe} from '../../../src/app/auto-align/fit-iris.js'
import {mouthSpan} from '../../../src/app/auto-align/eye-open.js'
import {chooseMouthWidth,photoMouthRatio} from '../../../src/app/match-image/mouth.js'
import {mouthAppearance,mouthGeometry} from '../../../src/app/match-image/mouth-state.js'
import {buildDentition} from '../../../src/head/dentition.js'
import {classifyCrowns,renderMasks,measureMasks,UPPER,LOWER,LIP} from './mouth-masks.js'

function crop(frame,r){
  const c=Object.assign(document.createElement('canvas'),{width:r.w,height:r.h})
  c.getContext('2d').drawImage(frame,-r.x,-r.y)
  return c
}
function regions(points,width,height){
  const point=i=>[(.5*width+points[i].x*height),(.5-points[i].y)*height]
  function rect(a,b,scale,aspect){
    const [x,y]=point(a),[u,v]=point(b)
    const w=Math.round(scale*Math.hypot(x-u,y-v)),h=Math.round(w*aspect)
    return {x:Math.round((x+u-w)/2),y:Math.round((y+v-h)/2),w,h}
  }
  return {mouth:rect(61,291,1.6,.65),eyes:rect(33,263,1.3,.31)}
}
function card(frame,box,reference){
  const eyes=crop(frame,box.eyes),mouth=crop(frame,box.mouth)
  const c=Object.assign(document.createElement('canvas'),{
    width:Math.max(eyes.width,mouth.width),height:mouth.height+2*eyes.height+8})
  const g=c.getContext('2d')
  g.drawImage(mouth,Math.floor((c.width-mouth.width)/2),0)
  const x=Math.floor((c.width-eyes.width)/2)
  g.drawImage(reference,x,mouth.height+4)
  g.drawImage(eyes,x,mouth.height+8+eyes.height)
  return c.toDataURL()
}
function binary(mask,cls,{w,h}){
  const c=Object.assign(document.createElement('canvas'),{width:w,height:h})
  const g=c.getContext('2d'),im=g.createImageData(w,h)
  for(let i=0;i<mask.length;i++){
    const v=mask[i]===cls?255:0
    im.data.set([v,v,v,255],4*i)
  }
  g.putImageData(im,0,0)
  return c.toDataURL()
}

export async function captureCandidates(ctx,{state,camera,tried,parse},photoPoints){
  const {figure}=ctx.stage
  // The mouth checkpoint predates the photo draft. Passing a groomless
  // look to hair-studio.update detaches the committed custom asset. Keep
  // it attached but invisible, preserving the checkpoint's stock hair.
  const groom=ctx.s.look.groom
  let replay=state
  if(groom?.cut==='custom'&&!state.look.groom){
    const look={...state.look,groom}
    if(look.hair==='studio')look.showHair=false
    replay={...state,look}
  }
  const probe=frontProbe(ctx,replay,camera)
  const {canvas,view}=probe,{width,height}=canvas
  const target=photoMouthRatio(photoPoints),start=state.head.values?.mouthWidth??0
  const frames=[]
  let box,reference,crowns
  try{
    if(!target||tried[0]?.name!=='baseline')throw Error('Missing mouth reference')
    for(const [index,candidate] of tried.entries()){
      const pose=value=>ctx.fitIdentity(false,{...state,head:{...state.head,
        values:{...state.head.values,mouthWidth:value},expression:{...candidate.expression},rawExpression:{...candidate.raw}}})
      const first=await probe.read(pose(start))
      if(!box){
        if(first.error)throw Error('Baseline capture: '+first.error)
        box=regions(first.points,width,height)
        reference=crop(canvas,box.eyes)
      }
      function save(stage,detection,value){
        const teeth=figure.group.getObjectByName('Teeth')
        if(!teeth?.geometry.userData.dental)throw Error('Missing posed dental mesh')
        // Tessellation and index ranges are invariant across dental styles.
        crowns??=classifyCrowns(buildDentition().crowns)
        const rect=box.mouth
        const {mask,penetration}=renderMasks({body:figure.mesh,teeth,crowns,camera:view,width,height,rect})
        const mid=detection.points?width/2+height*(detection.points[61].x+detection.points[291].x)/2-rect.x:rect.w/2
        const measures={...measureMasks(mask,rect.w,rect.h,mid),penetration,mid,rect}
        const read=detection.error?{error:detection.error}:{
          appearance:mouthAppearance(detection.photo,detection.points,parse),geometry:mouthGeometry(detection.points)}
        frames.push({index,stage,value,read,measures,card:card(canvas,box,reference),
          masks:{upper:binary(mask,UPPER,rect),lower:binary(mask,LOWER,rect),lip:binary(mask,LIP,rect)}})
      }
      save('before',first,start)
      const fit=await chooseMouthWidth(target,start,async value=>{
        const r=value===start?first:await probe.read(pose(value))
        return r.error?null:mouthSpan(r.points)
      })
      const value=fit?.value??start
      save('after',await probe.read(pose(value)),value)
      frames.at(-1).fit=fit
    }
    return {frames,target,start,box,view:view.matrixWorld.toArray(),projection:view.projectionMatrix.toArray()}
  }finally{
    probe.dispose()
    const look={...ctx.s.look,shade:'studio'}
    // An unavailable asset must not hide a capture failure in finally.
    const missing=look.groom?.cut==='custom'&&!figure.studio?.asset
    if(missing)look.showHair=false
    figure.update(ctx.fitIdentity(false,ctx.s),look)
    if(!missing)ctx.draw?.()
  }
}
