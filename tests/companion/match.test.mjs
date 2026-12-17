import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {crc32,deflateSync} from 'node:zlib'
import {createServer} from 'node:http'
import {createMatchService,matchMiddleware,geminiRequest,readGemini,civitaiToken,DEFAULT_MATCH_MODEL} from '../../services/match.mjs'
import {providerConfig} from '../../services/api-keys.mjs'
import {parseChoice,choiceSchema,CHOICE_PROMPT_VERSION,ATTRIBUTES} from '../../src/app/match-image/nose-choice.js'

// A w×h RGBA PNG whose pixels are all `fill` (so crops can differ).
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
const photo=png(256,256,10),cands=[20,40,60,80,100].map(f=>png(256,256,f))
const pick={choice:'C',confidence:'high'}
const reply=(value=pick)=>Response.json({candidates:[{content:{parts:[
  {thought:true,text:'thinking'},{text:typeof value==='string'?value:JSON.stringify(value)}]}}]})
const on={geminiMatch:true}
const service=(fetcher,env={})=>createMatchService({GEMINI_API_KEY:'mock',integrations:on,...env},fetcher)
const input=(extra={})=>({requestId:randomUUID(),attribute:'width',photo,candidates:cands,...extra})
const b64=u=>u.split(',')[1]

test('gemini: one request, photo then labelled candidates A–E, fixed prompt, temperature 0, schema',async()=>{
  const calls=[]
  const s=service(async(url,init)=>{calls.push([url,init]);return reply()})
  assert.deepEqual(await s.choose(input({prompt:'client text',model:'other'})),
    {choice:'C',confidence:'high',cached:false,cost:null,prompt:CHOICE_PROMPT_VERSION,provider:'gemini'})
  assert.equal(calls.length,1)
  const [url,init]=calls[0]
  assert.equal(url,'https://generativelanguage.googleapis.com/v1beta/models/'+DEFAULT_MATCH_MODEL+':generateContent')
  assert.equal(init.headers['x-goog-api-key'],'mock')
  assert.ok(!init.body.includes('client text'))
  const parts=JSON.parse(init.body).contents[0].parts
  assert.deepEqual(parts.filter(p=>p.text&&p.text.length<20).map(p=>p.text),
    ['Photo:','Candidate A:','Candidate B:','Candidate C:','Candidate D:','Candidate E:'])
  assert.deepEqual(parts.filter(p=>p.inlineData).map(p=>p.inlineData.data),[photo,...cands].map(b64))
  const prompt=parts.at(-1).text
  assert.match(prompt,/differ ONLY in the overall nose width across the nostril wings/)
  assert.match(prompt,/one of "A", "B", "C", "D", "E"/)
  assert.match(prompt,/Ignore skin colour, texture, lighting/)
  assert.deepEqual(JSON.parse(init.body).generationConfig,{temperature:0,candidateCount:1,responseMimeType:'application/json',responseJsonSchema:choiceSchema(5)})
  assert.deepEqual(choiceSchema(3).properties.choice.enum,['A','B','C'])
  assert.deepEqual(choiceSchema(5).properties.confidence.enum,['low','medium','high'])
  assert.match(geminiRequest('tipSize',b64(photo),cands.slice(0,3).map(b64)).contents[0].parts.at(-1).text,/size of the nose tip[\s\S]*one of "A", "B", "C";/)
})

test('cache: the same photo, candidates, order and attribute are answered once',async()=>{
  let n=0
  const s=service(async()=>{n++;return reply()})
  const a=await s.choose(input())
  assert.deepEqual(await s.choose(input()),{...a,cached:true,cost:0})
  assert.equal(n,1)
  await s.choose(input({candidates:[...cands].reverse()}))
  assert.equal(n,2,'another order is another question')
  await s.choose(input({attribute:'length'}))
  assert.equal(n,3)
  await service(async()=>{n++;return reply()}).choose(input())
  assert.equal(n,4,'a new Companion asks again')
})

test('malformed picks are null and never cached; letters beyond the candidates are malformed',async()=>{
  let n=0
  const bad=['nope','{}',JSON.stringify({choice:'F',confidence:'high'}),JSON.stringify({choice:'D',confidence:'high'}),
    JSON.stringify({choice:'a',confidence:'high'}),JSON.stringify({choice:'A',confidence:.9}),JSON.stringify({...pick,why:'x'})]
  for(const text of bad){
    const s=service(async()=>{n++;return reply(text)})
    const three=input({candidates:cands.slice(0,3)})
    assert.deepEqual(await s.choose(three),{choice:null,confidence:null,cached:false,cost:null,prompt:CHOICE_PROMPT_VERSION,provider:'gemini'},text)
    await s.choose({...three,requestId:randomUUID()})
  }
  assert.equal(n,2*bad.length)
  assert.equal(readGemini({candidates:[{content:{parts:[{thought:true,text:JSON.stringify(pick)}]}}]},5),null)
  assert.deepEqual(parseChoice(pick,5),pick)
  assert.equal(parseChoice({choice:'D',confidence:'low'},3),null)
})

test('inputs: 3 or 5 candidates of exactly 256 px PNGs, a known attribute, single-use ids',async()=>{
  let n=0
  const s=service(async()=>{n++;return reply()})
  for(const bad of [png(255,256),png(256,128),photo.replace('image/png','image/jpeg'),photo+'A',null])
    await assert.rejects(s.choose(input({photo:bad})),/normalized nose crops/)
  for(const candidates of [cands.slice(0,4),cands.slice(0,1),[],null,[...cands,photo]])
    await assert.rejects(s.choose(input({candidates})),/normalized nose crops/)
  await assert.rejects(s.choose(input({candidates:[...cands.slice(0,4),png(200,256)]})),/normalized nose crops/)
  await assert.rejects(s.choose(input({attribute:'nostrils'})),/Unknown nose attribute/)
  await assert.rejects(s.choose(input({requestId:'x'})),/operation ID/)
  const item=input()
  await s.choose(item)
  await assert.rejects(s.choose(item),/already submitted/)
  assert.equal(n,1)
  assert.deepEqual(ATTRIBUTES,['width','tipSize','length','bridge','tipUpturn'])
})

test('opt-in: off by default, off with Gemini, missing credentials; no provider call in any of them',async()=>{
  const never=()=>assert.fail('Unexpected call')
  for(const [env,reason] of [[{GEMINI_API_KEY:'k'},'off'],[{GEMINI_API_KEY:'k',integrations:{geminiMatch:false}},'off'],
    [{GEMINI_API_KEY:'k',integrations:{geminiMatch:true,geminiEnabled:false}},'off'],[{integrations:on},'key']]){
    const s=createMatchService(env,never)
    assert.equal(s.status.available,false)
    assert.equal(s.status.reason,reason)
    await assert.rejects(s.choose(input()),reason==='key'?/Gemini key in Settings/:/Enable photo matching/)
  }
  assert.deepEqual(service(never).status,{available:true,provider:'gemini'})
})

test('provider errors are summarised, never forwarded',async()=>{
  for(const [status,message] of [[429,/quota/],[403,/key and model access/],[500,/HTTP 500/]]){
    const s=service(async()=>new Response('{"error":"secret AIza-key echo"}',{status}))
    await assert.rejects(s.choose(input()),e=>message.test(e.message)&&!e.message.includes('secret'))
  }
  await assert.rejects(service(async()=>{throw Error('socket secret')}).choose(input()),e=>/No usable reply/.test(e.message)&&!e.message.includes('secret'))
})

test('route: local editor only, exact paths, status and choose (six crops fit the body limit)',async t=>{
  const s=service(async()=>reply())
  const server=createServer(matchMiddleware(s))
  await new Promise(r=>server.listen(0,'127.0.0.1',r))
  t.after(()=>server.close())
  const base='http://127.0.0.1:'+server.address().port
  const send=(path,init={})=>fetch(base+path,{...init,headers:{'x-forma':'match','content-type':'application/json',...init.headers}})
  assert.deepEqual(await (await send('/status')).json(),{available:true,provider:'gemini'})
  assert.equal((await send('/status',{headers:{'x-forma':'lips'}})).status,400)
  assert.equal((await send('/status',{headers:{origin:'https://evil.example'}})).status,400)
  for(const path of ['/choose/','/Choose','/nose','/classify'])
    assert.equal((await send(path,{method:'POST',body:JSON.stringify(input())})).status,400)
  const ok=await send('/choose',{method:'POST',body:JSON.stringify(input())})
  assert.equal(ok.status,200)
  assert.equal((await ok.json()).choice,'C')
})

// ---- Civitai orchestrator provider
const civ=(value=pick,extra={})=>Response.json({status:'succeeded',cost:{base:2,total:2},
  steps:[{$type:'chatCompletion',status:'succeeded',output:{choices:[{message:{content:JSON.stringify(value)}}],parsed:value}}],...extra})
const civService=(fetcher,env={},read)=>createMatchService({HUMANOIT_MATCH_PROVIDER:'civitai',HUMANOIT_CIVITAI_TOKEN:'civ-mock',integrations:on,...env},fetcher,read)

test('civitai: one chatCompletion workflow, labelled imageUrl parts, strict closed schema, minimal reasoning',async()=>{
  const calls=[]
  const s=civService(async(url,init)=>{calls.push([url,init]);return civ()})
  assert.deepEqual(await s.choose(input({model:'x'})),{choice:'C',confidence:'high',cached:false,cost:2,prompt:CHOICE_PROMPT_VERSION,provider:'civitai'})
  const [url,init]=calls[0]
  assert.equal(url,'https://orchestration.civitai.com/v2/consumer/workflows?wait=60')
  assert.equal(init.headers.Authorization,'Bearer civ-mock')
  assert.equal(init.redirect,'error')
  const step=JSON.parse(init.body).steps
  assert.equal(step.length,1)
  assert.equal(step[0].$type,'chatCompletion')
  const {model,temperature,maxTokens,reasoningEffort,messages,responseFormat}=step[0].input
  assert.deepEqual([model,temperature,maxTokens,reasoningEffort],['google/gemini-3.6-flash',0,2000,'minimal'])
  const content=messages[0].content
  // camelCase only: the orchestrator ignores OpenAI's image_url (the model then answers blind).
  assert.deepEqual(content.map(c=>Object.keys(c).sort().join()),[...Array(6)].flatMap(()=>['text,type','imageUrl,type']).concat('text,type'))
  assert.deepEqual(content.filter(c=>c.imageUrl).map(c=>c.imageUrl),[photo,...cands].map(url=>({url,detail:'low'})))
  assert.deepEqual(content.filter(c=>c.text?.length<20).map(c=>c.text),['Photo:','Candidate A:','Candidate B:','Candidate C:','Candidate D:','Candidate E:'])
  assert.equal(responseFormat.type,'json_schema')
  assert.equal(responseFormat.jsonSchema.strict,true)
  assert.deepEqual(responseFormat.jsonSchema.schema,{...choiceSchema(5),additionalProperties:false})
  assert.deepEqual(await s.choose(input()),{choice:'C',confidence:'high',cached:true,cost:0,prompt:CHOICE_PROMPT_VERSION,provider:'civitai'})
  assert.equal(calls.length,1)
})

test('civitai: model override; pick from parsed or content; malformed, unfinished and errors are not cached or echoed',async()=>{
  let body
  await civService(async(u,i)=>{body=JSON.parse(i.body);return civ()},{HUMANOIT_CIVITAI_MATCH_MODEL:' google/gemini-x '}).choose(input())
  assert.equal(body.steps[0].input.model,'google/gemini-x')
  const fallback=await civService(async()=>Response.json({status:'succeeded',cost:{total:1},
    steps:[{status:'succeeded',output:{choices:[{message:{content:JSON.stringify({choice:'E',confidence:'medium'})}}]}}]})).choose(input())
  assert.deepEqual([fallback.choice,fallback.confidence,fallback.cost],['E','medium',1])
  let n=0
  const bad=civService(async()=>{n++;return civ({choice:'B',confidence:'certain'})})
  assert.deepEqual(await bad.choose(input()),{choice:null,confidence:null,cached:false,cost:2,prompt:CHOICE_PROMPT_VERSION,provider:'civitai'})
  await bad.choose(input())
  assert.equal(n,2,'malformed is not cached')
  let m=0
  const slow=civService(async()=>{m++;return Response.json({status:'processing',cost:{total:2},steps:[{status:'processing'}]})})
  await assert.rejects(slow.choose(input()),/did not finish/)
  await assert.rejects(slow.choose(input()),/did not finish/)
  assert.equal(m,2)
  for(const [status,message] of [[401,/civitai whoami/],[402,/spend Buzz/],[403,/spend Buzz/],[429,/quota/],[500,/HTTP 500/]]){
    const s=civService(async()=>new Response('{"error":"Bearer civ-mock secret"}',{status}))
    await assert.rejects(s.choose(input()),e=>message.test(e.message)&&!e.message.includes('civ-mock')&&!e.message.includes('secret'))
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
  await s.choose(input())
  token='a-two'
  await s.choose(input({attribute:'length'}))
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
  assert.equal(createMatchService({HUMANOIT_CIVITAI_TOKEN:'c'},never).status.reason,'off')
  await assert.rejects(createMatchService({HUMANOIT_CIVITAI_TOKEN:'c'},never).choose(input()),/Enable photo matching/)
  process.env.HUMANOIT_CIVITAI_TOKEN='from-env'
  try{assert.equal(providerConfig({},{read:()=>({}),status:()=>({})}).HUMANOIT_CIVITAI_TOKEN,'from-env')}
  finally{delete process.env.HUMANOIT_CIVITAI_TOKEN}
})
