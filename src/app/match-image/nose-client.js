// Browser side of the nose fit: crops, candidate renders and the Companion
// route. The fit itself is pure (nose.js); matchImage reaches this module
// through `defaults.nose`, so tests inject their own.
import {localFetch} from '../../platform/companion.js'
import {CROP,noseBox,grayStretch,applyNose,sliderValue} from './nose.js'

async function request(route,body,signal){
  const response=await localFetch('match','/api/forma-match/'+route,{
    method:body?'POST':'GET',headers:{'Content-Type':'application/json','X-Forma':'match'},
    body:body&&JSON.stringify(body),cache:'no-store',signal
  },{interactive:false})
  if(!response.headers.get('Content-Type')?.includes('application/json'))throw Error('unavailable')
  const result=await response.json()
  if(!response.ok)throw Error(result.error||'unavailable')
  return result
}

// {available} or {available:false, reason} in toast words.
export async function noseStatus(){
  try{
    const r=await request('status',null,AbortSignal.timeout(5000))
    if(r.available===true)return {available:true}
    return {available:false,reason:r.reason==='key'?'no Gemini key or civitai login':'Gemini off'}
  }catch{return {available:false,reason:'Companion unavailable'}}
}

// One forced choice. cost: Buzz billed (Civitai), 0 when cached, null if unknown.
export async function chooseNose(attribute,photo,candidates,signal){
  const r=await request('choose',{requestId:crypto.randomUUID(),attribute,photo,candidates},signal)
  return {choice:r.choice??null,confidence:r.confidence??null,cached:r.cached===true,cost:typeof r.cost==='number'?r.cost:null}
}

// A CROP×CROP grayscale PNG of `source` inside `box` (noseBox).
export function cropBox(source,box){
  const canvas=Object.assign(document.createElement('canvas'),{width:CROP,height:CROP})
  const g=canvas.getContext('2d',{willReadFrequently:true})
  g.fillStyle='#000';g.fillRect(0,0,CROP,CROP)
  g.imageSmoothingQuality='high'
  g.drawImage(source,box.x,box.y,box.side,box.side,0,0,CROP,CROP)
  const frame=g.getImageData(0,0,CROP,CROP)
  grayStretch(frame.data)
  g.putImageData(frame,0,0)
  return canvas.toDataURL('image/png')
}

// The photo's crop around the nose, or null.
export function cropNose(source,points,ratio){
  const box=noseBox(points,ratio,source.naturalHeight||source.height)
  return box?cropBox(source,box):null
}

// The photo's inner-canthus span in its own pixels.
export function canthPixels(image,points){
  const h=image.naturalHeight||image.height
  return points?.[133]&&points?.[362]?Math.hypot(points[133].x-points[362].x,points[133].y-points[362].y)*h:0
}

// Candidate renders from the photo's camera (as the iris and smile fits
// render). The crop box comes from the detector on the state's own render
// and is reused for every candidate, so only the nose differs between them;
// a candidate's own detection would jitter the frame.
export function renderProbe(ctx,state,camera){
  let probe,box
  return {
    async candidates(s,key,values){
      const {frontProbe}=await import('../auto-align/fit-iris.js')
      probe??=frontProbe(ctx,state,camera)
      if(!box){
        const found=await probe.read(ctx.fitIdentity(false,s))
        if(found?.error||!found?.points)return null
        box=noseBox(found.points,found.ratio,probe.canvas.height)
        if(!box)return null
      }
      const crops=[],now=sliderValue(s.head,key)
      for(const v of values){
        await probe.read(ctx.fitIdentity(false,applyNose(s,{[key]:v-now})))
        crops.push(cropBox(probe.canvas,box))
      }
      return crops
    },
    dispose(){probe?.dispose()}
  }
}
