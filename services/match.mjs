import {createHash} from 'node:crypto'
import {execFile} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {promisify} from 'node:util'
import {providerConfig} from './api-keys.mjs'
import {NOSE_PROMPT,NOSE_PROMPT_VERSION,NOSE_SCHEMA,parseVerdict} from '../src/app/match-image/nose-verdict.js'

// Photo match through a vision model (opt-in, off by default): compare the
// photo's nose with the character's render. The editor sends two 256 px
// grayscale PNG crops at the same scale; this route sends ONE fixed prompt
// and returns only a validated verdict. No image or reply is stored; a small
// in-memory cache keyed by the crops, provider, model and prompt version
// keeps a repeated drop free and deterministic within one Companion run.
//
// Two providers, same request and checks:
// - gemini: Google's API with the key from Settings → Nano Banana (or a
//   Vertex project).
// - civitai: the Civitai orchestrator (a chatCompletion workflow step,
//   billed in Buzz), authenticated with the user's civitai CLI login. The
//   token stays here: HUMANOIT_CIVITAI_TOKEN, else the access token in the
//   CLI's config file (HUMANOIT_CIVITAI_CONFIG), read on every request. This
//   service never refreshes it: the CLI rotates its refresh token on each
//   refresh, so a second refresher would revoke the CLI's login. Run any
//   `civitai` command (e.g. `civitai whoami`) to refresh.
// HUMANOIT_MATCH_PROVIDER picks one; unset, Gemini is used when it has a key
// and Civitai when only a Civitai login is configured.
export const DEFAULT_MATCH_MODEL='gemini-3.6-flash'
export const DEFAULT_CIVITAI_MODEL='google/gemini-3.6-flash'
export const CIVITAI_URL='https://orchestration.civitai.com/v2/consumer/workflows?wait=60'
export const CROP=256
export const CACHE_SIZE=64
const missing='Add your Gemini key in Settings → Nano Banana, or sign in with the civitai CLI.'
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

// The Gemini request for one comparison: photo first, render second,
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

// OpenAI-style strict schemas need every object closed.
function closed(schema){
  if(schema?.type!=='object')return schema
  return {...schema,additionalProperties:false,properties:Object.fromEntries(Object.entries(schema.properties).map(([k,v])=>[k,closed(v)]))}
}
// The Civitai workflow for one comparison: the same prompt, crops and order
// as noseRequest, as one chatCompletion step. maxTokens leaves room for the
// model's reasoning (measured: 1127 reasoning tokens at default effort on a
// two-image control; 146 at "low"); a reply cut short is unreadable.
// The image key MUST be camelCase `imageUrl`: the orchestrator silently drops
// OpenAI's `image_url` and the model answers blind (measured: a two-digit
// control read -1/-1 with `image_url` and 4/7 with `imageUrl`; prompt tokens
// 98 vs 2276). detail "low" (~256 tokens per image, Gemini's size for images
// up to 384 px) still read both digits, and the crops are 256 px.
export function civitaiRequest(model,photo,render){
  const image=data=>({type:'image_url',imageUrl:{url:'data:image/png;base64,'+data,detail:'low'}})
  return {steps:[{$type:'chatCompletion',input:{model,temperature:0,maxTokens:2000,reasoningEffort:'low',
    messages:[{role:'user',content:[{type:'text',text:'Image 1 (the person):'},image(photo),
      {type:'text',text:'Image 2 (the character):'},image(render),{type:'text',text:NOSE_PROMPT}]}],
    responseFormat:{type:'json_schema',jsonSchema:{name:'nose_comparison',strict:true,schema:closed(NOSE_SCHEMA)}}}}]}
}

// The reply's JSON text, validated. null when anything is off.
export function readReply(data){
  const parts=data?.candidates?.[0]?.content?.parts
  if(!Array.isArray(parts))return null
  const text=parts.filter(p=>typeof p?.text==='string'&&!p.thought).map(p=>p.text).join('')
  if(!text||text.length>4000)return null
  try{return parseVerdict(JSON.parse(text))}catch{return null}
}

// A finished workflow's verdict (validated) and its Buzz cost.
export function readCivitai(data){
  const step=data?.steps?.[0],output=step?.output
  const cost=typeof data?.cost?.total==='number'?data.cost.total:null
  if(data?.status!=='succeeded'||step?.status!=='succeeded')return {verdict:null,cost,finished:false}
  let value=output?.parsed
  if(!value||typeof value!=='object'){
    const text=output?.choices?.[0]?.message?.content
    try{value=typeof text==='string'&&text.length<=4000?JSON.parse(text):null}catch{value=null}
  }
  return {verdict:parseVerdict(value),cost,finished:true}
}

// The bearer token for Civitai, read now; null when none is configured.
// Throws (without the token) when the CLI's login has expired.
export function civitaiToken(env,read=f=>readFileSync(f,'utf8'),now=Date.now()){
  const direct=env.HUMANOIT_CIVITAI_TOKEN?.trim()
  if(direct)return direct
  const file=env.HUMANOIT_CIVITAI_CONFIG?.trim()
  if(!file)return null
  let text
  try{text=read(file)}catch{throw Error('Cannot read the civitai CLI login. Run `civitai login`.')}
  // The CLI writes flat `key: value` YAML (internal/config/config.go).
  const field=k=>{
    for(const line of text.split('\n')){
      const m=/^([a-z_]+):\s*"?([^"\n]*?)"?\s*$/.exec(line)
      if(m?.[1]===k)return m[2]
    }
    return null
  }
  if(field('auth_kind')==='oauth'){
    const expiry=Date.parse(field('token_expiry')??'')
    // 10 s of margin: the CLI refreshes inside its own 30 s skew (auth/source.go).
    if(!(expiry>now+10000))throw Error('The civitai CLI login has expired. Run `civitai whoami` to refresh it.')
    return field('access_token')||null
  }
  return field('token')||null
}

export function cacheKey(model,photo,render){
  return createHash('sha256').update(NOSE_PROMPT_VERSION+'\0'+model+'\0'+photo+'\0'+render).digest('hex')
}

export function createMatchService(env,fetcher=fetch,read){
  const project=env.FORMA_GOOGLE_PROJECT?.trim()
  const geminiModel=env.FORMA_GEMINI_MATCH_MODEL?.trim()||DEFAULT_MATCH_MODEL
  const civitaiModel=env.HUMANOIT_CIVITAI_MATCH_MODEL?.trim()||DEFAULT_CIVITAI_MODEL
  const seen=new Map(),cache=new Map()
  // Opt-in: geminiMatch must be switched on, and Gemini itself not off.
  const enabled=()=>env.integrations?.geminiEnabled!==false&&env.integrations?.geminiMatch===true
  const civitaiConfigured=()=>!!(env.HUMANOIT_CIVITAI_TOKEN?.trim()||env.HUMANOIT_CIVITAI_CONFIG?.trim())
  function provider(){
    const chosen=env.HUMANOIT_MATCH_PROVIDER?.trim()
    if(chosen==='civitai'||chosen==='gemini')return chosen
    return env.GEMINI_API_KEY?.trim()||project||!civitaiConfigured()?'gemini':'civitai'
  }
  const keyed=()=>provider()==='civitai'?civitaiConfigured():!!(env.GEMINI_API_KEY?.trim()||project)
  // Provider errors can echo credentials or image bytes. Never forward them.
  function failed(response,name){
    if(response.status===429)throw Error(name+' quota reached. Check billing and rate limits.')
    if(name==='Civitai'&&response.status===401)throw Error('Civitai rejected the login. Run `civitai whoami` or `civitai login`.')
    if([401,402,403].includes(response.status))throw Error(name==='Civitai'?'Check that your Civitai login may spend Buzz.':'Check your Gemini key and model access.')
    throw Error(name+' request failed (HTTP '+response.status+').')
  }
  async function send(url,init,disconnect,name){
    try{
      const response=await fetcher(url,init)
      return {response,data:response.ok?await response.json():null}
    }catch{
      if(disconnect?.aborted)throw Error('Cancelled.')
      throw Error('No usable reply from '+name+'.')
    }
  }
  async function viaGemini(a,b,signal,disconnect){
    const key=env.GEMINI_API_KEY?.trim()
    const token=key?null:env.FORMA_GOOGLE_TOKEN||(await promisify(execFile)('gcloud',['auth','print-access-token'],{signal})
      .catch(()=>{throw Error('Sign in to gcloud for the selected Gemini project.')})).stdout.trim()
    const url=key?'https://generativelanguage.googleapis.com/v1beta/models/':
      'https://aiplatform.googleapis.com/v1/projects/'+encodeURIComponent(project)+'/locations/global/publishers/google/models/'
    const headers=key?{'x-goog-api-key':key}:{Authorization:'Bearer '+token}
    const {response,data}=await send(url+geminiModel+':generateContent',{method:'POST',headers:{...headers,'Content-Type':'application/json'},
      body:JSON.stringify(noseRequest(a,b)),signal,redirect:'error'},disconnect,'Google')
    if(!response.ok)failed(response,'Gemini')
    return {verdict:readReply(data),cost:null}
  }
  async function viaCivitai(a,b,signal,disconnect){
    const token=civitaiToken(env,read)
    if(!token)throw Error(missing)
    const {response,data}=await send(CIVITAI_URL,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
      body:JSON.stringify(civitaiRequest(civitaiModel,a,b)),signal,redirect:'error'},disconnect,'Civitai')
    if(!response.ok)failed(response,'Civitai')
    const reply=readCivitai(data)
    // Not finished within the wait: the work may still complete and be billed.
    if(!reply.finished)throw Error('Civitai did not finish the comparison in time.')
    return reply
  }
  async function nose({requestId,photo,render},disconnect){
    if(!enabled())throw Error(disabled)
    const via=provider()
    if(!keyed())throw Error(missing)
    const a=cropData(photo),b=cropData(render)
    if(typeof requestId!=='string'||!uuid.test(requestId))throw Error('Invalid operation ID.')
    const now=Date.now()
    for(const [id,ts] of seen)if(now-ts>3600000)seen.delete(id)
    if(seen.has(requestId))throw Error('This request was already submitted. Check the previous result.')
    seen.set(requestId,now)
    const id=cacheKey(via+':'+(via==='civitai'?civitaiModel:geminiModel),a,b)
    if(cache.has(id)){
      const verdict=cache.get(id)
      cache.delete(id);cache.set(id,verdict)
      return {verdict,cached:true,prompt:NOSE_PROMPT_VERSION,provider:via,cost:0}
    }
    const signal=AbortSignal.any([AbortSignal.timeout(via==='civitai'?90000:60000),...(disconnect?[disconnect]:[])])
    signal.throwIfAborted()
    const {verdict,cost}=via==='civitai'?await viaCivitai(a,b,signal,disconnect):await viaGemini(a,b,signal,disconnect)
    // A malformed reply is not cached: the caller skips the round.
    if(verdict){
      cache.set(id,verdict)
      while(cache.size>CACHE_SIZE)cache.delete(cache.keys().next().value)
    }
    return {verdict,cached:false,prompt:NOSE_PROMPT_VERSION,provider:via,cost}
  }
  return {get status(){
    if(!enabled())return {available:false,reason:'off',message:disabled}
    return keyed()?{available:true,provider:provider()}:{available:false,reason:'key',message:missing}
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
