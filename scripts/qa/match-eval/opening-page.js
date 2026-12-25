import {frontProbe} from '../../../src/app/auto-align/fit-iris.js'
import {mouthSpan} from '../../../src/app/auto-align/eye-open.js'
import {mouthRect,renderMasks} from '../../../src/app/auto-align/mouth-masks.js'
import {buildDentition} from '../../../src/head/dentition.js'
import {seam,toothBand,fixedGaps} from './seam.js'
import {photoBand,searchOpening} from './opening.js'

async function estimate(face){
  const url='/__seam/parser.js'
  const {faceCrop,readMouthParser,parseFace,argmax}=await import(/* @vite-ignore */ url)
  const model=readMouthParser(await (await fetch('/__seam/model')).arrayBuffer())
  const {photo:p,points}=face
  const crop=faceCrop(p,points,model.size)
  const labels=argmax(parseFace(model,crop.rgba))
  const at=i=>crop.toCrop([p.width/2+(p.reverse?-1:1)*p.height*points[i].x-.5,p.height*(.5-points[i].y)-.5])
  return photoBand(labels,model.size,at(face.retry?291:61),at(face.retry?61:291))
}

export async function openingStudy({ctx,face,camera,state,file},manual,preview=false){
  const source=await createImageBitmap(file)
  const canvas=Object.assign(document.createElement('canvas'),{width:1200,height:760})
  const g=canvas.getContext('2d')
  g.fillStyle='#242630';g.fillRect(0,0,1200,760)
  const card=(i,image,rect)=>{
    const k=Math.min(392/image.width,490/image.height),w=image.width*k
    g.drawImage(image,400*i+(400-w)/2,10,w,image.height*k)
    if(rect)g.drawImage(image,rect.x,rect.y,rect.w,rect.h,400*i+4,502,392,254)
  }
  card(0,source,mouthRect(face.points,source.width,source.height))
  source.close()
  const photo={...seam(face),fixedGaps:fixedGaps(face),width:mouthSpan(face.points)}
  const band=manual?manual.band:await estimate(face)
  const gaps=manual?.gaps??photo.gaps
  const target={...photo,gaps,band,open:manual?!!manual.open:!!band?.span,lower:!!manual?.lower,
    uncertain:!!manual?.uncertain||!gaps||(!band?.span&&Math.max(...gaps)>.02)}
  const {figure}=ctx.stage
  const probe=frontProbe(ctx,state,camera,true,true)
  const {width,height}=probe.canvas
  const crowns=buildDentition().crowns.map(c=>({...c,incisor:!c.lower}))
  const trials=[]
  let rect
  const frozen=JSON.stringify(state.head)
  const read=async(head,name)=>{
    const candidate={...state,head}
    const detection=await probe.readState(candidate)
    const r=seam(detection)
    if(!r)return null
    rect??=mouthRect(detection.points,width,height)
    const row=probe.posed(candidate,()=>{
      const teeth=figure.group.getObjectByName('Teeth')
      const mask=renderMasks({body:figure.mesh,teeth,crowns,camera:probe.view,width,height,rect})
      const measure=k=>toothBand(mask,rect,width,height,r.frame,k)
      return {...r,fixedGaps:fixedGaps(detection),width:mouthSpan(detection.points),teeth:{all:measure(0),upper:measure(1),lower:measure(2)}}
    })
    trials.push({name,expression:head.expression,raw:head.rawExpression,...row})
    if(name==='Current')card(1,probe.canvas,rect)
    if(name==='Recheck')card(2,probe.canvas,rect)
    return row
  }
  try{
    const result=await searchOpening(state.head,target,read,{preview})
    if(frozen!==JSON.stringify(state.head))throw Error('Changed frozen head')
    if(!result.original)throw Error('No current read')
    if(!result.changed)g.drawImage(canvas,400,0,400,760,800,0,400,760)
    return {sheet:canvas.toDataURL(),log:{preview,oracle:!!manual,photo,target,trials,result,width:state.head.values.mouthWidth}}
  }finally{probe.dispose()}
}
