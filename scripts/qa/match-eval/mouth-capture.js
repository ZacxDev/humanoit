import {mouthRect} from '../../../src/app/auto-align/mouth-masks.js'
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
  return {mouth:mouthRect(points,width,height),eyes:rect(33,263,1.3,.31)}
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

// Observe the exact frame that the chooser reads. A second render after
// committing the match can have different shadows even at identical poses.
export function mouthRecorder(ctx,state,parse,photoPoints){
  const {figure}=ctx.stage
  const target=photoMouthRatio(photoPoints),start=state.head.values?.mouthWidth??0
  const frames=[],spans=[]
  let box,reference,crowns,seconds=0

  function save({canvas,view},index,stage,detection,value){
    const {width,height}=canvas
    if(!box){
      if(detection.error)throw Error('Initial capture: '+detection.error)
      box=regions(detection.points,width,height)
      reference=crop(canvas,box.eyes)
    }
    const teeth=figure.group.getObjectByName('Teeth')
    if(!teeth?.geometry.userData.dental)throw Error('Missing posed dental mesh')
    // Tessellation and index ranges are invariant across dental styles.
    crowns??=classifyCrowns(buildDentition().crowns)
    const rect=box.mouth
    const {mask,penetration}=renderMasks({body:figure.mesh,teeth,crowns,camera:view,width,height,rect})
    const mid=detection.points?width/2+height*(detection.points[61].x+detection.points[291].x)/2-rect.x:rect.w/2
    const measures={...measureMasks(mask,rect.w,rect.h,mid),penetration,mid,rect}
    // Recompute independently from the same detection, never copy the
    // chooser's grid. The analyst can compare it with the original read.
    const read=detection.error?{error:detection.error}:{
      appearance:mouthAppearance(detection.photo,detection.points,parse),geometry:mouthGeometry(detection.points)}
    frames.push({index,stage,value,read,measures,card:card(canvas,box,reference),
      masks:{upper:binary(mask,UPPER,rect),lower:binary(mask,LOWER,rect),lip:binary(mask,LIP,rect)}})
  }

  return {
    before(probe,detection){
      const t=performance.now()
      save(probe,spans.length,'before',detection,start)
      spans.push(detection.error?null:mouthSpan(detection.points))
      seconds+=(performance.now()-t)/1000
    },
    async finish(probe,tried){
      if(!target||tried.length!==spans.length)throw Error('Incomplete mouth capture')
      for(const frame of frames){
        if(tried[frame.index].name.startsWith('bite')&&frame.read.appearance){
          const {paired,touching}=frame.measures
          frame.read.appearance.touching=paired?touching:null
        }
      }
      const t=performance.now()
      const pose=(candidate,value)=>ctx.fitIdentity(false,{...state,head:{...state.head,
        ...(value===start?{}:{values:{...state.head.values,mouthWidth:value}}),
        expression:{...candidate.expression},rawExpression:{...candidate.raw}}})
      try{
        for(const [index,candidate] of tried.entries()){
          const fit=await chooseMouthWidth(target,start,async value=>{
            if(value===start)return spans[index]
            const r=await probe.read(pose(candidate,value))
            return r.error?null:mouthSpan(r.points)
          })
          const value=fit?.value??start
          save(probe,index,'after',await probe.read(pose(candidate,value)),value)
          frames.at(-1).fit=fit
        }
        const {view}=probe
        this.result={frames,target,start,box,view:view.matrixWorld.toArray(),
          projection:view.projectionMatrix.toArray(),seconds:seconds+(performance.now()-t)/1000}
      }finally{
        // Leave the same pose and look as a normal search. Do not redraw
        // the editor or bind a later project's hair during the match.
        figure.update(pose(tried.at(-1),start),{...state.look,shade:'studio'})
      }
    }
  }
}
