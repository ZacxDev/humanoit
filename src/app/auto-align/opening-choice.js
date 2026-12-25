import {pickerProbe,THUMB} from './fit-iris.js'
import {mouthSpan} from './eye-open.js'
import {mouthRect,renderMasks} from './mouth-masks.js'
import {buildDentition} from '../../head/dentition.js'
import {searchOpening,openingHead} from '../match-image/opening.js'
import {seam,toothBand} from '../match-image/seam.js'
import {packFetch,hasPackageFile} from '../../platform/pack-reader.js'
import {currentCompanion,localFetch} from '../../platform/companion.js'
import {web} from '../../platform/host.js'
import {mouthParserKey,matchesHash,modelRoute,supportsPackageRoute} from '../../../services/package-catalog.mjs'
import files from '../../../services/pack-files.json' with {type:'json'}

async function parse(source,stop){
  const route=modelRoute('mouthParser')
  const companion=currentCompanion()
  const local=!web||companion?.connected&&supportsPackageRoute(route,companion.services?.packages)
  if(!local&&!hasPackageFile(mouthParserKey))return null
  let worker
  try{
    const response=local?await localFetch('packages',route,{cache:'no-store'},{interactive:false}):
      await packFetch('/match/mouth-parser.bin',{mode:'same-origin',redirect:'error',cache:'no-store'})
    if(!response.ok)return null
    const bytes=await response.arrayBuffer()
    const hash=await crypto.subtle.digest('SHA-256',bytes)
    const hex=Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('')
    if(!matchesHash(files[mouthParserKey],bytes.byteLength,hex))return null
    stop()
    worker=new Worker(new URL('../match-image/opening-worker.js',import.meta.url),{type:'module'})
    return await new Promise((resolve,reject)=>{
      worker.onmessage=e=>resolve(e.data)
      worker.onerror=reject
      worker.postMessage({...source,bytes},[bytes])
    })
  }catch(e){
    if(e?.name==='AbortError')throw e
    return null
  }finally{worker?.terminate()}
}

let crowns
export async function openingChoice(ctx,{state,camera,opening},stop,estimate=parse){
  const band=await estimate(opening,stop)
  stop()
  if(!band?.span)return null
  const {figure}=ctx.stage
  const probe=pickerProbe(ctx,state,camera)
  const {canvas,view}=probe,{width,height}=canvas
  let rect,before,preview
  async function read(head,name){
    await new Promise(resolve=>setTimeout(resolve,0))
    stop()
    const candidate={...state,head}
    const detection=await probe.readState(candidate)
    stop()
    const r=seam(detection)
    if(!r)return null
    if(name==='Current')before=canvas.toDataURL()
    if(name==='Recheck')preview=canvas.toDataURL()
    rect??=mouthRect(detection.points,width,height)
    return probe.posed(candidate,()=>{
      const teeth=figure.group.getObjectByName('Teeth')
      if(!teeth?.geometry.userData.dental||!figure.mesh.geometry.attributes.lipBand)return null
      crowns??=buildDentition().crowns.map(c=>({...c,incisor:!c.lower}))
      const mask=renderMasks({body:figure.mesh,teeth,crowns,camera:view,width,height,rect})
      const measure=k=>toothBand(mask,rect,width,height,r.frame,k)
      return {...r,width:mouthSpan(detection.points),teeth:{all:measure(0),lower:measure(2)}}
    })
  }
  try{
    const result=await searchOpening(state.head,{...opening,band},read)
    stop()
    if(!result.changed)return null
    const head=openingHead(state.head,result.pose)
    const crop=Object.assign(document.createElement('canvas'),{width:THUMB.w,height:THUMB.h})
    crop.getContext('2d').drawImage(canvas,rect.x,rect.y,rect.w,rect.h,0,0,THUMB.w,THUMB.h)
    return {family:'opening',expression:head.expression,raw:head.rawExpression,mouthWidth:head.values.mouthWidth,
      thumbnail:crop.toDataURL(),preview,before}
  }finally{probe.dispose()}
}
