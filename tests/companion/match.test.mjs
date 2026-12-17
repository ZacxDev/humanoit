import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {crc32,deflateSync} from 'node:zlib'
import {createServer} from 'node:http'
import {createMatchService,matchMiddleware,noseRequest,readReply,civitaiToken,DEFAULT_MATCH_MODEL} from '../../services/match.mjs'
import {providerConfig} from '../../services/api-keys.mjs'
import {parseVerdict,NOSE_SCHEMA,NOSE_PROMPT_VERSION,ATTRIBUTES} from '../../src/app/match-image/nose-verdict.js'

// A w×h RGBA PNG whose pixels are all `fill` (so two crops can differ).
function png(w=256,h=256,fill=0){
  function chunk(kind,content){
    const bytes=Buffer.concat([Buffer.from(kind),content]),out=Buffer.alloc(8+bytes.length)
    out.writeUInt32BE(content.length)
    bytes.copy(out,4)
    out.writeUInt32BE(crc32(bytes),4+bytes.length)
    return out
  }
  const header=Buffer.alloc(13)
  header.writeUInt32BE(w);header.writeUInt32BE(h,4);header[8]=8;header[9]=6
  return 'data:image/png;base64,'+Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),
    chunk('IDAT',deflateSync(Buffer.alloc(h*(1+w*4),fill))),chunk('IEND',Buffer.alloc(0))]).toString('base64')
}
const photo=png(256,256,10),render=png(256,256,200)
const verdict={width:{verdict:'much narrower',confidence:'high'},bridge:{verdict:'same',confidence:'medium'},
  tipSize:{verdict:'smaller',confidence:'medium'},tipUpturn:{verdict:'same',confidence:'low'},
  length:{verdict:'longer',confidence:'high'},nostrils:{verdict:'less',confidence:'medium'}}
const reply=(value=verdict)=>Response.json({candidates:[{content:{parts:[
  {thought:true,text:'thinking'},{text:typeof value==='string'?value:JSON.stringify(value)}]}}]})
const on={geminiMatch:true}
const service=(fetcher,env={})=>createMatchService({GEMINI_API_KEY:'mock',integrations:on,...env},fetcher)
const input=(extra={})=>({requestId:randomUUID(),photo,render,...extra})

test('one request: photo then render, fixed prompt, temperature 0, schema-constrained JSON',async()=>{
  const calls=[]
  const s=service(async(url,init)=>{calls.push([url,init]);return reply()})
  const out=await s.nose(input({prompt:'client text',model:'other'}))
  assert.deepEqual(out,{verdict,cached:false,prompt:NOSE_PROMPT_VERSION,provider:'gemini',cost:null})
  assert.equal(calls.length,1)
  const [url,init]=calls[0]
  assert.equal(url,'https://generativelanguage.googleapis.com/v1beta/models/'+DEFAULT_MATCH_MODEL+':generateContent')
  assert.equal(init.headers['x-goog-api-key'],'mock')
  assert.ok(!init.body.includes('client text'))
  const body=JSON.parse(init.body)
  const parts=body.contents[0].parts
  assert.deepEqual(parts.map(p=>p.text?'text':p.inlineData.mimeType),['text','image/png','text','image/png','text'])
  assert.equal(parts[1].inlineData.data,photo.split(',')[1])
  assert.equal(parts[3].inlineData.data,render.split(',')[1])
  assert.match(parts[4].text,/Ignore skin colour, texture, lighting/)
  assert.match(parts[4].text,/PERSON's nose \(image 1\) relative to the CHARACTER's nose \(image 2\)/)
  assert.deepEqual(body.generationConfig,{temperature:0,candidateCount:1,responseMimeType:'application/json',responseJsonSchema:NOSE_SCHEMA})
  assert.deepEqual(noseRequest('A','B').contents[0].parts.filter(p=>p.inlineData).map(p=>p.inlineData.data),['A','B'])
  // The schema names every attribute with its own fixed vocabulary.
  assert.deepEqual(NOSE_SCHEMA.required,['width','bridge','tipSize','tipUpturn','length','nostrils'])
  assert.deepEqual(NOSE_SCHEMA.properties.width.properties.verdict.enum,['much narrower','narrower','same','wider','much wider'])
  assert.deepEqual(NOSE_SCHEMA.properties.tipUpturn.properties.verdict.enum,['much less','less','same','more','much more'])
  assert.deepEqual(NOSE_SCHEMA.properties.length.properties.confidence.enum,['low','medium','high'])
})

test('the model override comes from the environment, never the request',async()=>{
  const urls=[]
  const s=service(async url=>{urls.push(url);return reply()},{FORMA_GEMINI_MATCH_MODEL:' gemini-x '})
  await s.nose(input({model:'gemini-y'}))
  assert.match(urls[0],/models\/gemini-x:generateContent$/)
})

test('cache: the same crops are answered once; a different render or a new Companion asks again',async()=>{
  let n=0
  const s=service(async()=>{n++;return reply()})
  const a=await s.nose(input())
  const b=await s.nose(input())
  assert.equal(n,1)
  assert.deepEqual(b,{verdict:a.verdict,cached:true,prompt:NOSE_PROMPT_VERSION,provider:'gemini',cost:0})
  await s.nose(input({render:png(256,256,90)}))
  assert.equal(n,2)
  await s.nose(input({photo:render,render:photo}))
  assert.equal(n,3,'order matters: photo and render are not interchangeable')
  await service(async()=>{n++;return reply()}).nose(input())
  assert.equal(n,4)
})

test('malformed replies are null and never cached',async()=>{
  let n=0
  const bad=['not json','{}',JSON.stringify({...verdict,extra:{verdict:'same',confidence:'low'}}),
    JSON.stringify({...verdict,width:{verdict:'slightly wider',confidence:'high'}}),
    JSON.stringify({...verdict,width:{verdict:'wider',confidence:.9}}),
    JSON.stringify({...verdict,bridge:{verdict:'smaller',confidence:'high'}}),
    JSON.stringify({...verdict,length:{verdict:'longer',confidence:'high',why:'x'}}),
    JSON.stringify(Object.fromEntries(Object.entries(verdict).slice(1)))]
  for(const text of bad){
    const s=service(async()=>{n++;return reply(text)})
    assert.deepEqual(await s.nose(input()),{verdict:null,cached:false,prompt:NOSE_PROMPT_VERSION,provider:'gemini',cost:null},text)
    await s.nose(input())
  }
  assert.equal(n,2*bad.length)
  assert.equal(readReply({candidates:[{content:{parts:[{thought:true,text:JSON.stringify(verdict)}]}}]}),null)
  assert.deepEqual(parseVerdict(verdict),verdict)
  assert.deepEqual(Object.keys(parseVerdict(verdict)),ATTRIBUTES)
})

test('opt-in: off by default, off with Gemini, missing key; no provider call in any of them',async()=>{
  const never=()=>assert.fail('Unexpected call')
  for(const [env,reason] of [[{GEMINI_API_KEY:'k'},'off'],[{GEMINI_API_KEY:'k',integrations:{geminiMatch:false}},'off'],
    [{GEMINI_API_KEY:'k',integrations:{geminiMatch:true,geminiEnabled:false}},'off'],[{integrations:on},'key']]){
    const s=createMatchService(env,never)
    assert.equal(s.status.available,false)
    assert.equal(s.status.reason,reason)
    await assert.rejects(s.nose(input()),reason==='key'?/Gemini key in Settings/:/Enable photo matching/)
  }
  assert.deepEqual(service(never).status,{available:true,provider:'gemini'})
})

test('crops must be exactly 256 px PNGs; ids are single-use',async()=>{
  let n=0
  const s=service(async()=>{n++;return reply()})
  for(const bad of [png(255,256),png(256,128),photo.replace('image/png','image/jpeg'),photo+'A','https://x/y.png',null])
    await assert.rejects(s.nose(input({photo:bad})),/normalized nose crops/)
  await assert.rejects(s.nose(input({requestId:'x'})),/operation ID/)
  const item=input()
  await s.nose(item)
  await assert.rejects(s.nose(item),/already submitted/)
  assert.equal(n,1)
})

test('provider errors are summarised, never forwarded',async()=>{
  for(const [status,message] of [[429,/quota/],[403,/key and model access/],[500,/HTTP 500/]]){
    const s=service(async()=>new Response('{"error":"secret AIza-key echo"}',{status}))
    await assert.rejects(s.nose(input()),e=>message.test(e.message)&&!e.message.includes('secret'))
  }
  await assert.rejects(service(async()=>{throw Error('socket secret')}).nose(input()),e=>/No usable reply/.test(e.message)&&!e.message.includes('secret'))
})

test('route: local editor only, exact paths, status and nose',async t=>{
  const s=service(async()=>reply())
  const server=createServer(matchMiddleware(s))
  await new Promise(r=>server.listen(0,'127.0.0.1',r))
  t.after(()=>server.close())
  const base='http://127.0.0.1:'+server.address().port
  const send=(path,init={})=>fetch(base+path,{...init,headers:{'x-forma':'match','content-type':'application/json',...init.headers}})
  assert.deepEqual(await (await send('/status')).json(),{available:true,provider:'gemini'})
  assert.equal((await send('/status',{headers:{'x-forma':'lips'}})).status,400)
  assert.equal((await send('/status',{headers:{origin:'https://evil.example'}})).status,400)
  for(const path of ['/nose/','/Nose','/classify'])
    assert.equal((await send(path,{method:'POST',body:JSON.stringify(input())})).status,400)
  const ok=await send('/nose',{method:'POST',body:JSON.stringify(input())})
  assert.equal(ok.status,200)
  assert.deepEqual((await ok.json()).verdict,verdict)
})

// ---- Civitai orchestrator provider
const civ=(value=verdict,extra={})=>Response.json({status:'succeeded',cost:{base:2,total:2},
  steps:[{$type:'chatCompletion',status:'succeeded',output:{choices:[{message:{content:JSON.stringify(value)}}],parsed:value}}],...extra})
const civService=(fetcher,env={},read)=>createMatchService({HUMANOIT_MATCH_PROVIDER:'civitai',HUMANOIT_CIVITAI_TOKEN:'civ-mock',integrations:on,...env},fetcher,read)

test('civitai: one chatCompletion workflow, photo then render, fixed prompt, strict closed schema, low reasoning',async()=>{
  const calls=[]
  const s=civService(async(url,init)=>{calls.push([url,init]);return civ()})
  assert.deepEqual(await s.nose(input({model:'x'})),{verdict,cached:false,prompt:NOSE_PROMPT_VERSION,provider:'civitai',cost:2})
  assert.equal(calls.length,1)
  const [url,init]=calls[0]
  assert.equal(url,'https://orchestration.civitai.com/v2/consumer/workflows?wait=60')
  assert.equal(init.headers.Authorization,'Bearer civ-mock')
  assert.equal(init.redirect,'error')
  const body=JSON.parse(init.body)
  assert.equal(body.steps.length,1)
  const step=body.steps[0]
  assert.equal(step.$type,'chatCompletion')
  const {model,temperature,maxTokens,reasoningEffort,messages,responseFormat}=step.input
  assert.deepEqual([model,temperature,maxTokens,reasoningEffort],['google/gemini-3.6-flash',0,2000,'low'])
  const content=messages[0].content
  assert.deepEqual(content.map(c=>c.type),['text','image_url','text','image_url','text'])
  // camelCase only: the orchestrator ignores OpenAI's image_url (the model then answers blind).
  assert.deepEqual([content[1].imageUrl,content[3].imageUrl],[{url:photo,detail:'low'},{url:render,detail:'low'}])
  assert.deepEqual(content.map(c=>Object.keys(c).sort()),[['text','type'],['imageUrl','type'],['text','type'],['imageUrl','type'],['text','type']])
  assert.match(content[4].text,/PERSON's nose \(image 1\) relative to the CHARACTER's nose \(image 2\)/)
  assert.equal(responseFormat.type,'json_schema')
  assert.equal(responseFormat.jsonSchema.strict,true)
  const schema=responseFormat.jsonSchema.schema
  assert.equal(schema.additionalProperties,false)
  assert.equal(schema.properties.width.additionalProperties,false)
  assert.deepEqual(schema.required,NOSE_SCHEMA.required)
  assert.deepEqual(schema.properties.length.properties.verdict.enum,NOSE_SCHEMA.properties.length.properties.verdict.enum)
  // Cached: no second workflow, no second charge.
  assert.deepEqual(await s.nose(input()),{verdict,cached:true,prompt:NOSE_PROMPT_VERSION,provider:'civitai',cost:0})
  assert.equal(calls.length,1)
})

test('civitai: model override; reply from parsed or content; malformed, unfinished and errors are not cached or echoed',async()=>{
  let body
  await civService(async(u,i)=>{body=JSON.parse(i.body);return civ()},{HUMANOIT_CIVITAI_MATCH_MODEL:' google/gemini-x '}).nose(input())
  assert.equal(body.steps[0].input.model,'google/gemini-x')
  const fallback=await civService(async()=>Response.json({status:'succeeded',cost:{total:1},
    steps:[{status:'succeeded',output:{choices:[{message:{content:JSON.stringify(verdict)}}]}}]})).nose(input())
  assert.deepEqual([fallback.verdict,fallback.cost],[verdict,1])
  let n=0
  const bad=civService(async()=>{n++;return civ({...verdict,width:{verdict:'wider',confidence:'certain'}})})
  assert.deepEqual(await bad.nose(input()),{verdict:null,cached:false,prompt:NOSE_PROMPT_VERSION,provider:'civitai',cost:2})
  await bad.nose(input())
  assert.equal(n,2,'malformed is not cached')
  let m=0
  const slow=civService(async()=>{m++;return Response.json({status:'processing',cost:{total:2},steps:[{status:'processing'}]})})
  await assert.rejects(slow.nose(input()),/did not finish/)
  await assert.rejects(slow.nose(input()),/did not finish/)
  assert.equal(m,2)
  for(const [status,message] of [[401,/civitai whoami/],[402,/spend Buzz/],[403,/spend Buzz/],[429,/quota/],[500,/HTTP 500/]]){
    const s=civService(async()=>new Response('{"error":"Bearer civ-mock secret"}',{status}))
    await assert.rejects(s.nose(input()),e=>message.test(e.message)&&!e.message.includes('civ-mock')&&!e.message.includes('secret'))
  }
})

test('civitai token: env first, else the CLI login read on each request; expired or missing never leaks',async()=>{
  const now=Date.parse('2026-12-17T05:00:00Z')
  const cfg=(token,expiry)=>`access_token: ${token}\nauth_kind: oauth\nbase_url: https://civitai.com\nrefresh_token: r-secret\nscope: "1"\ntoken: ""\ntoken_expiry: "${expiry}"\n`
  assert.equal(civitaiToken({HUMANOIT_CIVITAI_TOKEN:' t1 ',HUMANOIT_CIVITAI_CONFIG:'/x'},()=>assert.fail('read')),'t1')
  assert.equal(civitaiToken({HUMANOIT_CIVITAI_CONFIG:'/x'},()=>cfg('a-live','2026-12-17T06:00:00Z'),now),'a-live')
  assert.throws(()=>civitaiToken({HUMANOIT_CIVITAI_CONFIG:'/x'},()=>cfg('a-old','2026-12-17T05:00:09Z'),now),
    e=>/expired.*civitai whoami/.test(e.message)&&!e.message.includes('a-old'))
  assert.equal(civitaiToken({HUMANOIT_CIVITAI_CONFIG:'/x'},()=>'auth_kind: api_key\ntoken: k-key\n',now),'k-key')
  assert.equal(civitaiToken({},()=>assert.fail('read')),null)
  assert.throws(()=>civitaiToken({HUMANOIT_CIVITAI_CONFIG:'/missing'},()=>{throw Error('ENOENT')}),/civitai login/)
  // Read per request: a refreshed login is used without restarting.
  let token='a-one'
  const seen=[]
  const s=createMatchService({HUMANOIT_MATCH_PROVIDER:'civitai',HUMANOIT_CIVITAI_CONFIG:'/cfg',integrations:on},
    async(u,i)=>{seen.push(i.headers.Authorization);return civ()},()=>cfg(token,'2099-01-01T00:00:00Z'))
  await s.nose(input())
  token='a-two'
  await s.nose(input({render:png(256,256,77)}))
  assert.deepEqual(seen,['Bearer a-one','Bearer a-two'])
  assert.ok(!JSON.stringify(s.status).includes('a-two'))
})

test('provider choice: explicit, else Gemini with a key, else Civitai with a login; none means "key" and no call',async()=>{
  const never=()=>assert.fail('Unexpected call')
  const status=env=>createMatchService({integrations:on,...env},never).status
  assert.deepEqual(status({HUMANOIT_CIVITAI_TOKEN:'c'}),{available:true,provider:'civitai'})
  assert.deepEqual(status({HUMANOIT_CIVITAI_TOKEN:'c',GEMINI_API_KEY:'g'}),{available:true,provider:'gemini'})
  assert.deepEqual(status({HUMANOIT_CIVITAI_TOKEN:'c',GEMINI_API_KEY:'g',HUMANOIT_MATCH_PROVIDER:'civitai'}),{available:true,provider:'civitai'})
  assert.equal(status({GEMINI_API_KEY:'g',HUMANOIT_MATCH_PROVIDER:'civitai'}).reason,'key')
  assert.equal(status({HUMANOIT_CIVITAI_TOKEN:'c',HUMANOIT_MATCH_PROVIDER:'gemini'}).reason,'key')
  // Off stays off whatever the login.
  assert.equal(createMatchService({HUMANOIT_CIVITAI_TOKEN:'c'},never).status.reason,'off')
  await assert.rejects(createMatchService({HUMANOIT_CIVITAI_TOKEN:'c'},never).nose(input()),/Enable photo matching/)
  // The Companion reads the Civitai settings from its own environment at access time.
  process.env.HUMANOIT_CIVITAI_TOKEN='from-env'
  try{assert.equal(providerConfig({},{read:()=>({}),status:()=>({})}).HUMANOIT_CIVITAI_TOKEN,'from-env')}
  finally{delete process.env.HUMANOIT_CIVITAI_TOKEN}
})
