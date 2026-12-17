import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {crc32,deflateSync} from 'node:zlib'
import {createServer} from 'node:http'
import {createMatchService,matchMiddleware,noseRequest,readReply,DEFAULT_MATCH_MODEL} from '../../services/match.mjs'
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
  assert.deepEqual(out,{verdict,cached:false,prompt:NOSE_PROMPT_VERSION})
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
  assert.deepEqual(b,{verdict:a.verdict,cached:true,prompt:NOSE_PROMPT_VERSION})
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
    assert.deepEqual(await s.nose(input()),{verdict:null,cached:false,prompt:NOSE_PROMPT_VERSION},text)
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
    await assert.rejects(s.nose(input()),reason==='key'?/Gemini key/:/Enable photo matching/)
  }
  assert.deepEqual(service(never).status,{available:true})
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
  assert.deepEqual(await (await send('/status')).json(),{available:true})
  assert.equal((await send('/status',{headers:{'x-forma':'lips'}})).status,400)
  assert.equal((await send('/status',{headers:{origin:'https://evil.example'}})).status,400)
  for(const path of ['/nose/','/Nose','/classify'])
    assert.equal((await send(path,{method:'POST',body:JSON.stringify(input())})).status,400)
  const ok=await send('/nose',{method:'POST',body:JSON.stringify(input())})
  assert.equal(ok.status,200)
  assert.deepEqual((await ok.json()).verdict,verdict)
})
