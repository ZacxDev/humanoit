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

export async function workerBand(worker,source,bytes,signal){
  let abort
  try{
    signal?.throwIfAborted()
    return await new Promise((resolve,reject)=>{
      abort=()=>reject(signal.reason)
      signal?.addEventListener('abort',abort,{once:true})
      worker.onmessage=e=>resolve(e.data)
      worker.onerror=reject
      worker.onmessageerror=reject
      worker.postMessage({...source,bytes},[bytes])
    })
  }finally{
    signal?.removeEventListener('abort',abort)
    worker.terminate()
  }
}

export async function parse(source,signal,stop){
  signal?.throwIfAborted()
  const route=modelRoute('mouthParser')
  const companion=currentCompanion()
  const local=!web||companion?.connected&&supportsPackageRoute(route,companion.services?.packages)
  if(!local&&!hasPackageFile(mouthParserKey))return null
  try{
    const response=local?await localFetch('packages',route,{cache:'no-store',signal},{interactive:false}):
      await packFetch('/match/mouth-parser.bin',{mode:'same-origin',redirect:'error',cache:'no-store',signal})
    if(!response.ok)return null
    const bytes=await response.arrayBuffer()
    const hash=await crypto.subtle.digest('SHA-256',bytes)
    const hex=Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('')
    if(!matchesHash(files[mouthParserKey],bytes.byteLength,hex))return null
    signal?.throwIfAborted()
    stop?.() // The figure may have moved during model fetch or verification.
    const worker=new Worker(new URL('../match-image/opening-worker.js',import.meta.url),{type:'module'})
    return await workerBand(worker,source,bytes,signal)
  }catch(e){
    if(e?.name==='AbortError')throw e
    return null
  }
}

// The preview guards forbid adding lower pixels, losing the entire
// existing lower row, or losing all enamel. None needs a landmark frame.
export function rejectMask(mask,originalLower){
  let lower=0,upper=false
  for(const value of mask){
    if(value===2)lower++
    if(value===1)upper=true
  }
  return lower>originalLower||(!lower&&(originalLower>0||!upper))
}

let crowns
export async function openingChoice(ctx,{state,camera,opening},stop,estimate=parse){
  const band=await estimate(opening)
  stop()
  if(!band?.span)return null
  const {figure}=ctx.stage
  const probe=pickerProbe(ctx,state,camera)
  const {canvas,view}=probe,{width,height}=canvas
  let rect,before,preview,originalLower
  function depth(candidate){
    return probe.posed(candidate,()=>{
      const teeth=figure.group.getObjectByName('Teeth')
      if(!teeth?.geometry.userData.dental||!figure.mesh.geometry.attributes.lipBand)return null
      crowns??=buildDentition().crowns.map(c=>({...c,incisor:!c.lower}))
      return renderMasks({body:figure.mesh,teeth,crowns,camera:view,width,height,rect})
    })
  }
  async function read(head,name){
    await new Promise(resolve=>setTimeout(resolve,0))
    stop()
    const candidate={...state,head}
    // Current establishes the fixed rect. Always repeat the winner in full.
    const early=name==='Trial'?depth(candidate):null
    if(name==='Trial'&&(!early||rejectMask(early,originalLower)))return null
    const detection=await probe.readState(candidate)
    stop()
    const r=seam(detection)
    if(!r)return null
    if(name==='Current')before=canvas.toDataURL()
    if(name==='Recheck')preview=canvas.toDataURL()
    rect??=mouthRect(detection.points,width,height)
    const mask=early??depth(candidate)
    if(!mask)return null
    const measure=k=>toothBand(mask,rect,width,height,r.frame,k)
    const lower=measure(2)
    if(name==='Current')originalLower=lower.pixels
    return {...r,width:mouthSpan(detection.points),teeth:{all:measure(0),lower}}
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
