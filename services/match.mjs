import {createHash} from 'node:crypto'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {providerConfig} from './api-keys.mjs'
import {NOSE_PROMPT,NOSE_PROMPT_VERSION,NOSE_SCHEMA,parseVerdict} from '../src/app/match-image/nose-verdict.js'

// Photo match through Gemini (opt-in, off by default): compare the photo's
// nose with the character's render. The editor sends two 256 px grayscale
// PNG crops at the same scale; this route sends ONE fixed prompt and
// returns only a validated verdict. No image or reply is stored; a small
// in-memory cache keyed by the crops and the prompt version keeps a repeated
// drop free and deterministic within one Companion run.
export const DEFAULT_MATCH_MODEL='gemini-3.6-flash'
export const CROP=256
export const CACHE_SIZE=64
const missing='Add your Gemini key in Settings → Nano Banana.'
const disabled='Enable photo matching in Settings → Nano Banana.'
const badCrop='Expected two normalized nose crops from the editor.'
const signature=Buffer.from('89504e470d0a1a0a0000000d49484452','hex')
const trailer=Buffer.from('0000000049454e44ae426082','hex')
const uuid=/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i

// A CROP×CROP PNG data URL, else throws. Returns the base64 payload.
export function cropData(url){
  const prefix='data:image/png;base64,'
  if(typeof url!=='string'||url.length>400000||!url.startsWith(prefix))throw Error(badCrop)
  const data=url.slice(prefix.length),bytes=Buffer.from(data,'base64')
  if(data!==bytes.toString('base64')||bytes.length<57||!bytes.subarray(0,16).equals(signature)||
    bytes.readUInt32BE(16)!==CROP||bytes.readUInt32BE(20)!==CROP||!bytes.subarray(-12).equals(trailer))throw Error(badCrop)
  return data
}

// The provider request for one comparison: photo first, render second,
// temperature 0, JSON constrained by the schema. Exported for tests.
export function noseRequest(photo,render){
  return {
    contents:[{role:'user',parts:[
      {text:'Image 1 (the person):'},{inlineData:{mimeType:'image/png',data:photo}},
      {text:'Image 2 (the character):'},{inlineData:{mimeType:'image/png',data:render}},
      {text:NOSE_PROMPT}]}],
    generationConfig:{temperature:0,candidateCount:1,responseMimeType:'application/json',responseJsonSchema:NOSE_SCHEMA}
  }
}

// The reply's JSON text, validated. null when anything is off.
export function readReply(data){
  const parts=data?.candidates?.[0]?.content?.parts
  if(!Array.isArray(parts))return null
  const text=parts.filter(p=>typeof p?.text==='string'&&!p.thought).map(p=>p.text).join('')
  if(!text||text.length>4000)return null
  try{return parseVerdict(JSON.parse(text))}catch{return null}
}

export function cacheKey(model,photo,render){
  return createHash('sha256').update(NOSE_PROMPT_VERSION+'\0'+model+'\0'+photo+'\0'+render).digest('hex')
}

export function createMatchService(env,fetcher=fetch){
  const project=env.FORMA_GOOGLE_PROJECT?.trim()
  const model=env.FORMA_GEMINI_MATCH_MODEL?.trim()||DEFAULT_MATCH_MODEL
  const seen=new Map(),cache=new Map()
  // Opt-in: geminiMatch must be switched on, and Gemini itself not off.
  const enabled=()=>env.integrations?.geminiEnabled!==false&&env.integrations?.geminiMatch===true
  const keyed=()=>!!(env.GEMINI_API_KEY?.trim()||project)
  async function nose({requestId,photo,render},disconnect){
    if(!enabled())throw Error(disabled)
    const key=env.GEMINI_API_KEY?.trim()
    if(!key&&!project)throw Error(missing)
    const a=cropData(photo),b=cropData(render)
    if(typeof requestId!=='string'||!uuid.test(requestId))throw Error('Invalid operation ID.')
    const now=Date.now()
    for(const [id,ts] of seen)if(now-ts>3600000)seen.delete(id)
    if(seen.has(requestId))throw Error('This request was already submitted. Check the previous result.')
    seen.set(requestId,now)
    const id=cacheKey(model,a,b)
    if(cache.has(id)){
      const verdict=cache.get(id)
      cache.delete(id);cache.set(id,verdict)
      return {verdict,cached:true,prompt:NOSE_PROMPT_VERSION}
    }
    const signal=AbortSignal.any([AbortSignal.timeout(60000),...(disconnect?[disconnect]:[])])
    signal.throwIfAborted()
    const token=key?null:env.FORMA_GOOGLE_TOKEN||(await promisify(execFile)('gcloud',['auth','print-access-token'],{signal})
      .catch(()=>{throw Error('Sign in to gcloud for the selected Gemini project.')})).stdout.trim()
    const url=key?'https://generativelanguage.googleapis.com/v1beta/models/':
      'https://aiplatform.googleapis.com/v1/projects/'+encodeURIComponent(project)+'/locations/global/publishers/google/models/'
    const headers=key?{'x-goog-api-key':key}:{Authorization:'Bearer '+token}
    let response,data
    try{
      response=await fetcher(url+model+':generateContent',{method:'POST',headers:{...headers,'Content-Type':'application/json'},
        body:JSON.stringify(noseRequest(a,b)),signal,redirect:'error'})
      if(response.ok)data=await response.json()
    }catch{
      if(disconnect?.aborted)throw Error('Cancelled.')
      throw Error('No usable reply from Google.')
    }
    // Provider errors can echo credentials or image bytes. Never forward them.
    if(response.status===429)throw Error('Gemini quota reached. Check Gemini billing and rate limits.')
    if([401,403].includes(response.status))throw Error('Check your Gemini key and model access.')
    if(!response.ok)throw Error('Gemini request failed (HTTP '+response.status+').')
    const verdict=readReply(data)
    // A malformed reply is not cached: the caller skips the round.
    if(!verdict)return {verdict:null,cached:false,prompt:NOSE_PROMPT_VERSION}
    cache.set(id,verdict)
    while(cache.size>CACHE_SIZE)cache.delete(cache.keys().next().value)
    return {verdict,cached:false,prompt:NOSE_PROMPT_VERSION}
  }
  return {get status(){
    if(!enabled())return {available:false,reason:'off',message:disabled}
    return keyed()?{available:true}:{available:false,reason:'key',message:missing}
  },nose}
}

export function matchMiddleware(service){
  return async(req,res)=>{
    res.setHeader('Cache-Control','no-store')
    res.setHeader('Content-Type','application/json')
    const abort=new AbortController()
    res.once('close',()=>{if(!res.writableEnded)abort.abort()})
    try{
      const {host,origin}=req.headers
      if(!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)||!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)||
        req.headers['x-forma']!=='match'||origin&&origin!=='http://'+host&&origin!=='https://'+host)throw Error('Local editor access only.')
      if(req.method==='GET'&&req.url==='/status')return res.end(JSON.stringify(service.status))
      if(req.method!=='POST'||req.url!=='/nose'||!/^application\/json(?:;|$)/i.test(req.headers['content-type']))throw Error('Unknown match request.')
      const chunks=[]
      let size=0
      for await(const c of req){
        size+=c.length
        if(size>801000)throw Error(badCrop)
        chunks.push(c)
      }
      let input
      try{input=JSON.parse(Buffer.concat(chunks))}catch{throw Error(badCrop)}
      res.end(JSON.stringify(await service.nose(input??{},abort.signal)))
    }catch(err){
      if(res.destroyed)return
      res.statusCode=400
      res.end(JSON.stringify({error:err.message}))
    }
  }
}
function setup(server){
  const env=providerConfig(server)
  server.middlewares.use('/api/forma-match',matchMiddleware(createMatchService(env)))
}
export const matchService={name:'forma-match',configureServer:setup,configurePreviewServer:setup}
