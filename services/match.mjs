import {createHash} from 'node:crypto'
import {execFile} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {promisify} from 'node:util'
import {providerConfig} from './api-keys.mjs'
import {ATTRIBUTES,CHOICE_PROMPT_VERSION,choicePrompt,choiceSchema,parseChoice,LETTERS} from '../src/app/match-image/nose-choice.js'

// Photo match through a vision model (opt-in, off by default): which of K
// candidate renders has the nose closest to the photo's, for one attribute
// (nose-choice.js). The editor sends 256 px grayscale PNG crops at the same
// scale: the photo, then the candidates labelled A, B, ... in the order it
// chose. This route sends ONE fixed prompt and returns only a validated
// pick. No image or reply is stored; a small in-memory cache keyed by every
// crop, the attribute, provider, model and prompt version keeps a repeated
// question free and deterministic within one Companion run.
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
export const COUNTS=[3,5]
export const CACHE_SIZE=64
const missing='Add your Gemini key in Settings → Nano Banana, or sign in with the civitai CLI.'
const disabled='Enable photo matching in Settings → Nano Banana.'
const badCrop='Expected normalized nose crops from the editor.'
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

// Labelled sequence: "Photo:", photo, "Candidate A:", A, ... then the prompt.
function sequence(attribute,photo,candidates,image,text){
  return [text('Photo:'),image(photo),...candidates.flatMap((c,i)=>[text('Candidate '+LETTERS[i]+':'),image(c)]),
    text(choicePrompt(attribute,candidates.length))]
}

// The Gemini request: temperature 0, JSON constrained by the schema.
export function geminiRequest(attribute,photo,candidates){
  return {
    contents:[{role:'user',parts:sequence(attribute,photo,candidates,data=>({inlineData:{mimeType:'image/png',data}}),text=>({text}))}],
    generationConfig:{temperature:0,candidateCount:1,responseMimeType:'application/json',responseJsonSchema:choiceSchema(candidates.length)}
  }
}

// The Civitai workflow: one chatCompletion step, same sequence. The image
// key MUST be camelCase `imageUrl`: the orchestrator silently drops OpenAI's
// `image_url` and the model answers blind (measured: a two-digit control read
// -1/-1 with `image_url` and 4/7 with `imageUrl`). detail "low" (~256 tokens
// per image) still read both digits; the crops are 256 px. Reasoning effort
// "minimal": on a known-answer choice (one candidate as the photo) it picked
// the right candidate with no reasoning tokens for 2 Buzz, where "low" spent
// 448 reasoning tokens and 5 Buzz and picked the wrong one; "none" fails.
// maxTokens still leaves room in case a model reasons anyway. Strict schemas
// need closed objects.
export function civitaiRequest(model,attribute,photo,candidates){
  const image=data=>({type:'image_url',imageUrl:{url:'data:image/png;base64,'+data,detail:'low'}})
  return {steps:[{$type:'chatCompletion',input:{model,temperature:0,maxTokens:2000,reasoningEffort:'minimal',
    messages:[{role:'user',content:sequence(attribute,photo,candidates,image,text=>({type:'text',text}))}],
    responseFormat:{type:'json_schema',jsonSchema:{name:'nose_choice',strict:true,
      schema:{...choiceSchema(candidates.length),additionalProperties:false}}}}}]}
}

// Gemini's reply text, validated. null when anything is off.
export function readGemini(data,count){
  const parts=data?.candidates?.[0]?.content?.parts
  if(!Array.isArray(parts))return null
  const text=parts.filter(p=>typeof p?.text==='string'&&!p.thought).map(p=>p.text).join('')
  if(!text||text.length>4000)return null
  try{return parseChoice(JSON.parse(text),count)}catch{return null}
}

// A finished workflow's pick (validated) and its Buzz cost.
export function readCivitai(data,count){
  const step=data?.steps?.[0],output=step?.output
  const cost=typeof data?.cost?.total==='number'?data.cost.total:null
  if(data?.status!=='succeeded'||step?.status!=='succeeded')return {pick:null,cost,finished:false}
  let value=output?.parsed
  if(!value||typeof value!=='object'){
    const text=output?.choices?.[0]?.message?.content
    try{value=typeof text==='string'&&text.length<=4000?JSON.parse(text):null}catch{value=null}
  }
  return {pick:parseChoice(value,count),cost,finished:true}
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

export function cacheKey(model,attribute,photo,candidates){
  return createHash('sha256').update([CHOICE_PROMPT_VERSION,model,attribute,photo,...candidates].join('\0')).digest('hex')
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
  async function viaGemini(attribute,photo,candidates,signal,disconnect){
    const key=env.GEMINI_API_KEY?.trim()
    const token=key?null:env.FORMA_GOOGLE_TOKEN||(await promisify(execFile)('gcloud',['auth','print-access-token'],{signal})
      .catch(()=>{throw Error('Sign in to gcloud for the selected Gemini project.')})).stdout.trim()
    const url=key?'https://generativelanguage.googleapis.com/v1beta/models/':
      'https://aiplatform.googleapis.com/v1/projects/'+encodeURIComponent(project)+'/locations/global/publishers/google/models/'
    const headers=key?{'x-goog-api-key':key}:{Authorization:'Bearer '+token}
    const {response,data}=await send(url+geminiModel+':generateContent',{method:'POST',headers:{...headers,'Content-Type':'application/json'},
      body:JSON.stringify(geminiRequest(attribute,photo,candidates)),signal,redirect:'error'},disconnect,'Google')
    if(!response.ok)failed(response,'Gemini')
    return {pick:readGemini(data,candidates.length),cost:null}
  }
  async function viaCivitai(attribute,photo,candidates,signal,disconnect){
    const token=civitaiToken(env,read)
    if(!token)throw Error(missing)
    const {response,data}=await send(CIVITAI_URL,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
      body:JSON.stringify(civitaiRequest(civitaiModel,attribute,photo,candidates)),signal,redirect:'error'},disconnect,'Civitai')
    if(!response.ok)failed(response,'Civitai')
    const reply=readCivitai(data,candidates.length)
    // Not finished within the wait: the work may still complete and be billed.
    if(!reply.finished)throw Error('Civitai did not finish the comparison in time.')
    return reply
  }
  async function choose({requestId,attribute,photo,candidates},disconnect){
    if(!enabled())throw Error(disabled)
    const via=provider()
    if(!keyed())throw Error(missing)
    if(!ATTRIBUTES.includes(attribute))throw Error('Unknown nose attribute.')
    if(!Array.isArray(candidates)||!COUNTS.includes(candidates.length))throw Error(badCrop)
    const a=cropData(photo),list=candidates.map(cropData)
    if(typeof requestId!=='string'||!uuid.test(requestId))throw Error('Invalid operation ID.')
    const now=Date.now()
    for(const [id,ts] of seen)if(now-ts>3600000)seen.delete(id)
    if(seen.has(requestId))throw Error('This request was already submitted. Check the previous result.')
    seen.set(requestId,now)
    const id=cacheKey(via+':'+(via==='civitai'?civitaiModel:geminiModel),attribute,a,list)
    const base={prompt:CHOICE_PROMPT_VERSION,provider:via}
    if(cache.has(id)){
      const pick=cache.get(id)
      cache.delete(id);cache.set(id,pick)
      return {...pick,cached:true,cost:0,...base}
    }
    const signal=AbortSignal.any([AbortSignal.timeout(via==='civitai'?90000:60000),...(disconnect?[disconnect]:[])])
    signal.throwIfAborted()
    const {pick,cost}=via==='civitai'?await viaCivitai(attribute,a,list,signal,disconnect):await viaGemini(attribute,a,list,signal,disconnect)
    // A malformed reply is not cached: the caller skips the attribute.
    if(!pick)return {choice:null,confidence:null,cached:false,cost,...base}
    cache.set(id,pick)
    while(cache.size>CACHE_SIZE)cache.delete(cache.keys().next().value)
    return {...pick,cached:false,cost,...base}
  }
  return {get status(){
    if(!enabled())return {available:false,reason:'off',message:disabled}
    return keyed()?{available:true,provider:provider()}:{available:false,reason:'key',message:missing}
  },choose}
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
      if(req.method!=='POST'||req.url!=='/choose'||!/^application\/json(?:;|$)/i.test(req.headers['content-type']))throw Error('Unknown match request.')
      const chunks=[]
      let size=0
      for await(const c of req){
        size+=c.length
        // Six crops at most (photo + 5), each under 400 kB of base64.
        if(size>2500000)throw Error(badCrop)
        chunks.push(c)
      }
      let input
      try{input=JSON.parse(Buffer.concat(chunks))}catch{throw Error(badCrop)}
      res.end(JSON.stringify(await service.choose(input??{},abort.signal)))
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
