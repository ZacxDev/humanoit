import {frontProbe} from '../../../src/app/auto-align/fit-iris.js'
import {mouthRect,renderMasks} from '../../../src/app/auto-align/mouth-masks.js'
import {buildDentition} from '../../../src/head/dentition.js'
import {blendshapesOf,expressionFromBlendshapes} from '../../../src/app/match-image/expression.js'
import {styleSmile} from '../../../src/head/dental-identity.js'
import {variants,seam,toothBand} from './seam.js'

export async function study({ctx,face,camera,state,file}){
  const {figure}=ctx.stage
  const probe=frontProbe(ctx,state,camera,true,true)
  const {width,height}=probe.canvas
  const crowns=buildDentition().crowns.map(c=>({...c,incisor:!c.lower}))
  const sheet=Object.assign(document.createElement('canvas'),{width:7*330,height:710})
  const g=sheet.getContext('2d')
  g.fillStyle='#242630'
  g.fillRect(0,0,sheet.width,sheet.height)
  const fmt=n=>n==null?'—':n.toFixed(3)
  function card(i,source,row,rect){
    const x=i*330+6
    g.fillStyle='#fff'
    g.font='bold 20px sans-serif'
    g.fillText(row.name,x,29)
    const k=Math.min(318/source.width,380/source.height)
    g.drawImage(source,x+(318-source.width*k)/2,40,source.width*k,source.height*k)
    if(rect)g.drawImage(source,rect.x,rect.y,rect.w,rect.h,x,427,318,207)
    g.font='16px monospace'
    g.fillText('Corner L '+fmt(row.corners?.L)+'   R '+fmt(row.corners?.R),x,657)
    g.fillText('Gap '+fmt(row.gaps?.[3])+'   Teeth '+fmt(row.teeth?.all.span),x,685)
  }
  const log={detector:face.blendshapes,retry:!!face.retry,mapped:expressionFromBlendshapes(blendshapesOf(face)),
    expression:state.head.expression,overrides:state.head.rawExpression,width:state.head.values?.mouthWidth??0,
    camera:probe.view.projectionMatrix.clone().multiply(probe.view.matrixWorldInverse).toArray(),
    photo:{name:'Source',...seam(face)},rows:[]}
  try{
    const source=await createImageBitmap(file)
    card(0,source,log.photo,mouthRect(face.points,source.width,source.height))
    source.close()
    let rect
    for(const {name,head} of variants(state.head)){
      const candidate={...state,head}
      const r=await probe.readState(candidate)
      const read=seam(r)
      if(!read)throw Error('Missing mouth detection on '+name)
      rect??=mouthRect(r.points,width,height)
      const row=probe.posed(candidate,m=>{
        const teeth=figure.group.getObjectByName('Teeth')
        const mask=renderMasks({body:figure.mesh,teeth,crowns,camera:probe.view,width,height,rect})
        const band=k=>toothBand(mask,rect,width,height,read.frame,k)
        const names=ctx.body.head.rawControls
        const raw=styleSmile({raw:names},m.head.raw,head.smileStyle)
        const channels=Object.fromEntries(names.map((n,i)=>[n,raw[i]]).filter(([n])=>/^(jaw|mouth)/.test(n)))
        return {name,expression:head.expression,overrides:head.rawExpression,channels,...read,
          teeth:{all:band(0),upper:band(1),lower:band(2)}}
      })
      log.rows.push(row)
      card(log.rows.length,probe.canvas,row,rect)
    }
    return {log,sheet:sheet.toDataURL()}
  }finally{probe.dispose()}
}
