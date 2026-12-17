// Browser side of the nose fit: crops and the Companion route. The fit
// itself is pure (nose.js); matchImage reaches this module through
// `defaults.nose`, so tests inject their own.
import {localFetch} from '../../platform/companion.js'
import {CROP,noseBox,grayStretch} from './nose.js'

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

export async function askNose(photo,render,signal){
  const r=await request('nose',{requestId:crypto.randomUUID(),photo,render},signal)
  // cost: Buzz billed for this call (Civitai), 0 when cached, null if unknown.
  return {verdict:r.verdict??null,cached:r.cached===true,cost:typeof r.cost==='number'?r.cost:null}
}

// A CROP×CROP grayscale PNG of `source` around the nose, or null.
export function cropNose(source,points,ratio){
  const h=source.naturalHeight||source.height
  const box=noseBox(points,ratio,h)
  if(!box)return null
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

// The photo's inner-canthus span in its own pixels.
export function canthPixels(image,points){
  const h=image.naturalHeight||image.height
  return points?.[133]&&points?.[362]?Math.hypot(points[133].x-points[362].x,points[133].y-points[362].y)*h:0
}

// Render the state from the photo's camera (as the iris and smile fits do)
// and crop the render the same way, from the render's own detection.
export function renderProbe(ctx,state,camera){
  let probe
  return {
    async crop(s){
      const {frontProbe}=await import('../auto-align/fit-iris.js')
      probe??=frontProbe(ctx,state,camera)
      const found=await probe.read(ctx.fitIdentity(false,s))
      if(found?.error||!found?.points)return null
      return cropNose(probe.canvas,found.points,found.ratio)
    },
    dispose(){probe?.dispose()}
  }
}
