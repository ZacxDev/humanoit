import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {crc32,deflateSync} from 'node:zlib'
import {matchImage} from '../../src/app/match-image/index.js'
import {planMatch} from '../../src/app/match-image/plan.js'
import {classify} from '../../src/app/match-image/classify.js'
import {noseBox,noseGate,noseMoves,fitNose,applyNose,grayStretch,NOSE_YAW_LIMIT,MIN_CANTH_PX,MAX_CALLS_PER_DROP} from '../../src/app/match-image/nose.js'
import {NOSE_STEPS} from '../../src/app/match-image/nose-steps.js'
import {createMatchService} from '../../services/match.mjs'
import {face} from './fixtures/match-image.mjs'

globalThis.window??=new EventTarget()

const words={width:'same',bridge:'same',tipSize:'same',tipUpturn:'same',length:'same',nostrils:'same'}
// A verdict: every attribute "same"/high except the given ones ([word, confidence]).
const say=(over={})=>Object.fromEntries(Object.keys(words).map(k=>[k,{verdict:over[k]?.[0]??'same',confidence:over[k]?.[1]??'high'}]))

test('crop box: centred between nasion and subnasale, 2.4 inner-canthus spans, in source pixels',()=>{
  const points=[]
  points[133]={x:-.05,y:.1};points[362]={x:.05,y:.1}
  points[168]={x:.01,y:.1};points[2]={x:-.01,y:-.1}
  // 1000 px tall, ratio .8: canth .1 h = 100 px; side 240 px; centre (0,0) → (400,500).
  assert.deepEqual(noseBox(points,.8,1000),{x:280,y:380,side:240,canthPx:100})
  assert.equal(noseBox(points.slice(0,300),.8,1000),null)
})

test('gate: side view, small face and head crops are skipped with a reason',()=>{
  const f={points:[]}
  assert.equal(NOSE_YAW_LIMIT,15)
  assert.equal(MIN_CANTH_PX,54)
  assert.equal(noseGate({face:f,yaw:15,canthPx:54}),null)
  assert.equal(noseGate({face:f,yaw:-15,canthPx:200}),null)
  assert.equal(noseGate({face:f,yaw:15.1,canthPx:200}),'side view')
  assert.equal(noseGate({face:f,yaw:-16,canthPx:200}),'side view')
  assert.equal(noseGate({face:f,yaw:null,canthPx:200}),'side view')
  assert.equal(noseGate({face:f,yaw:0,canthPx:53.9}),'face too small')
  assert.equal(noseGate({face:{...f,crop:{side:.2}},yaw:0,canthPx:200}),'face too small')
  assert.equal(noseGate({face:null,yaw:0,canthPx:200}),'no face')
})

test('grayscale stretch: luminance, 2-98 % range to 0-255, opaque',()=>{
  // 50 pixels: 25 at RGB (10,10,10), 25 at (110,110,110) → 0 and 255.
  const data=new Uint8ClampedArray(200)
  for(let i=0;i<50;i++)data.set(i<25?[10,10,10,7]:[110,110,110,7],4*i)
  grayStretch(data)
  assert.deepEqual([...data.slice(0,4)],[0,0,0,255])
  assert.deepEqual([...data.slice(196)],[255,255,255,255])
  // Colour is discarded: pure red and its luminance-equal grey map alike.
  const a=new Uint8ClampedArray([255,0,0,255,0,0,0,255,255,255,255,255]),b=new Uint8ClampedArray([54,54,54,255,0,0,0,255,255,255,255,255])
  assert.deepEqual([...grayStretch(a)],[...grayStretch(b)])
})

test('verdict → slider steps: literal travel per word, from the sweep table',()=>{
  const m=v=>noseMoves(say(v)).moves
  assert.deepEqual(m({width:['much narrower','high']}),{noseWidth:-56})
  assert.deepEqual(m({width:['narrower','medium']}),{noseWidth:-23})
  assert.deepEqual(m({width:['wider','high']}),{noseWidth:23})
  assert.deepEqual(m({width:['much wider','high']}),{noseWidth:56})
  assert.deepEqual(m({bridge:['wider','high']}),{bridgeSpan:24})
  assert.deepEqual(m({bridge:['much narrower','high']}),{bridgeSpan:-61})
  assert.deepEqual(m({tipSize:['larger','high']}),{tipSpan:21})
  assert.deepEqual(m({tipSize:['smaller','medium']}),{tipSpan:-21})
  assert.deepEqual(m({tipUpturn:['more','high']}),{tipLift:37})
  assert.deepEqual(m({tipUpturn:['much less','high']}),{tipLift:-91})
  assert.deepEqual(m({length:['longer','high']}),{nasalDrop:43})
  assert.deepEqual(m({length:['shorter','high']}),{nasalDrop:-43})
  // Nostril visibility is recorded, never mapped.
  assert.deepEqual(m({nostrils:['much more','high']}),{})
  assert.deepEqual(Object.values(NOSE_STEPS).map(t=>t.key),['noseWidth','bridgeSpan','tipSpan','tipLift','nasalDrop'])
})

test('low confidence and "same" stop an attribute; a direction flip halves its step',()=>{
  const low=noseMoves(say({width:['much wider','low'],length:['longer','medium']}))
  assert.deepEqual(low.moves,{nasalDrop:43})
  assert.equal(low.memory.width.done,true)
  // Done stays done even if a later round disagrees.
  assert.deepEqual(noseMoves(say({width:['wider','high'],length:['longer','high']}),low.memory).moves,{nasalDrop:43})
  const r1=noseMoves(say({width:['wider','high']}))
  const r2=noseMoves(say({width:['narrower','high']}),r1.memory)
  assert.deepEqual(r2.moves,{noseWidth:-11})
  const r3=noseMoves(say({width:['wider','high']}),r2.memory)
  assert.deepEqual(r3.moves,{noseWidth:6})
  const same=noseMoves(say({}))
  assert.deepEqual(same.moves,{})
  assert.ok(Object.values(same.memory).every(m=>m.done))
})

test('applyNose writes the inspectors\' values: shape sliders and both anatomy sides',()=>{
  const s={head:{values:{noseWidth:10}}}
  const out=applyNose(s,{noseWidth:-23,bridgeSpan:24})
  assert.equal(out.head.values.noseWidth,-13)
  assert.equal(out.head.anatomy.left.bridgeSpan,24)
  assert.equal(out.head.anatomy.right.bridgeSpan,24)
  assert.equal(s.head.values.noseWidth,10,'input untouched')
  assert.equal(applyNose({head:{values:{noseWidth:90}}},{noseWidth:40}).head.values.noseWidth,100)
})

test('fit loop: render → ask → move until "same"; counts calls and cache hits; hard cap',async()=>{
  const replies=[{verdict:say({width:['wider','high']}),cached:false},{verdict:say({width:['wider','medium']}),cached:true},{verdict:say(),cached:false}]
  const shots=[]
  const fit=await fitNose({state:{head:{values:{}}},photo:'P',
    render:async s=>{shots.push(s.head.values.noseWidth??0);return 'R'+shots.length},ask:async()=>replies.shift()})
  assert.deepEqual(shots,[0,23,46])
  assert.deepEqual(fit.deltas,{noseWidth:46})
  assert.equal(fit.state.head.values.noseWidth,46)
  assert.deepEqual([fit.calls,fit.cacheHits,fit.requests,fit.stop],[2,1,3,'matched'])
  // Hard cap: never more requests than MAX_CALLS_PER_DROP, whatever the rounds.
  let n=0
  const capped=await fitNose({state:{head:{values:{}}},photo:'P',rounds:10,render:async()=>'R',
    ask:async()=>{n++;return {verdict:say({length:['longer','high']})}}})
  assert.equal(MAX_CALLS_PER_DROP,3)
  assert.equal(n,3)
  assert.equal(capped.stop,'call cap')
  assert.deepEqual(capped.deltas,{nasalDrop:60},'total travel is capped at MAX_TRAVEL')
  // Unreadable reply or failed request: stop, keep what earlier rounds did.
  const bad=[{verdict:say({tipSize:['larger','high']})},{verdict:null}]
  const half=await fitNose({state:{head:{values:{}}},photo:'P',render:async()=>'R',ask:async()=>bad.shift()})
  assert.deepEqual([half.deltas,half.stop],[{tipSpan:21},'unreadable reply'])
  const failed=await fitNose({state:{head:{values:{}}},photo:'P',render:async()=>'R',ask:async()=>{throw Error('quota')}})
  assert.deepEqual([failed.deltas,failed.stop,failed.calls],[{},'Gemini request failed',1])
  // At the slider's end the reported travel is what landed (90 → 100: +10).
  const end=await fitNose({state:{head:{values:{noseWidth:90}}},photo:'P',render:async()=>'R',
    ask:async()=>({verdict:say({width:['much wider','high']})}),rounds:1})
  assert.deepEqual([end.deltas,end.state.head.values.noseWidth],[{noseWidth:10},100])
  const blind=await fitNose({state:{head:{values:{}}},photo:'P',render:async()=>null,ask:()=>assert.fail('asked without a render')})
  assert.equal(blind.stop,'render not readable')
})

test('plan: the nose follows a frontal face shape fit on a MetaHuman only',()=>{
  const regions=p=>p.steps.map(s=>s.region)
  assert.deepEqual(regions(planMatch(classify({face:face()}))),['face','nose','appearance','hair'])
  assert.deepEqual(regions(planMatch(classify({face:face({yaw:30})}))),['head','hair'])
  assert.ok(!regions(planMatch(classify({face:face()}),{engine:'momentum'})).includes('nose'))
  assert.ok(!regions(planMatch(classify({face:face()}),{locked:true})).includes('nose'))
})

// ---- The drop, end to end through the real Companion service with a fake fetcher.
function png(fill){
  function chunk(kind,content){
    const bytes=Buffer.concat([Buffer.from(kind),content]),out=Buffer.alloc(8+bytes.length)
    out.writeUInt32BE(content.length);bytes.copy(out,4);out.writeUInt32BE(crc32(bytes),4+bytes.length)
    return out
  }
  const header=Buffer.alloc(13)
  header.writeUInt32BE(256);header.writeUInt32BE(256,4);header[8]=8;header[9]=6
  return 'data:image/png;base64,'+Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),
    chunk('IDAT',deflateSync(Buffer.alloc(256*(1+256*4),fill))),chunk('IEND',Buffer.alloc(0))]).toString('base64')
}
const project=()=>({engine:'epic',name:'Test',attachments:{},head:{jaw:1},look:{skin:1},angles:{head:[0,0,0]},pose:'a',targets:{},fitTargets:{},digits:{},detail:{}})
function editor(){
  const log={edits:[],toasts:[]}
  const ctx={s:project(),loading:false,pending:null,motion:{active:false},fixed:false,dom:{busy:{textContent:''}},draw(){},
    snapshot(){return structuredClone(ctx.s)},
    async task(label,fn){ctx.loading=true;try{return await fn()}finally{ctx.loading=false}},
    edit(write,phase,options){log.edits.push({before:structuredClone(ctx.s),phase,options});write(ctx.s)},
    notify(...args){log.toasts.push(args)}}
  return {ctx,log}
}
function drop({found=face(),answers=[],status,canthPx=100,env={GEMINI_API_KEY:'mock',integrations:{geminiMatch:true}}}={}){
  const fetched=[],renders=[]
  const service=createMatchService(env,async(url,init)=>{
    fetched.push(JSON.parse(init.body))
    const value=answers.shift()
    return Response.json({candidates:[{content:{parts:[{text:JSON.stringify(value)}]}}]})
  })
  const deps={decode:async()=>({image:{src:'blob:photo'},release(){}}),detect:async()=>({pose:null,face:found}),
    locked:async()=>false,bodyHeight:()=>1.8,pixels:()=>({data:new Uint8ClampedArray(4),width:1,height:1}),
    compute:async(ctx,pairs,isFace,scope,o)=>({results:[{mode:'face',changed:1}],outcome:{state:{...o.base,head:{...o.base.head,jaw:9}},
      placements:[[pairs[0].key,{x:0,height:.3,camera:{focal:50}}]],changed:[{mode:'face',changed:1}],local:false}}),
    appearance:async(ctx,state)=>({state,info:{}}),
    nose:{
      status:async()=>status??(service.status.available?{available:true}:{available:false,reason:service.status.reason==='key'?'no Gemini key or civitai login':'Gemini off'}),
      ask:async(photo,render)=>service.nose({requestId:randomUUID(),photo,render}),
      photo:async()=>({crop:png(7),canthPx}),
      probe:async(ctx,state,camera)=>({crop:async s=>{renders.push({noseWidth:s.head.values?.noseWidth??0,camera});return png(100+renders.length)},dispose(){}})
    }}
  return {deps,fetched,renders}
}

test('drop: "much narrower" narrows the nose inside the ONE edit, rendered from the face fit camera',async()=>{
  const {ctx,log}=editor()
  const {deps,fetched,renders}=drop({answers:[say({width:['much narrower','high']}),say()]})
  await matchImage(ctx,{name:'p.jpg',type:'image/jpeg'},deps)
  assert.equal(log.edits.length,1)
  assert.equal(log.edits[0].before.head.values?.noseWidth,undefined,'nothing written before the edit')
  assert.equal(ctx.s.head.values?.noseWidth,-56)
  assert.equal(ctx.s.head.jaw,9,'on top of the face fit')
  assert.equal(fetched.length,2)
  assert.deepEqual(renders,[{noseWidth:0,camera:{focal:50}},{noseWidth:-56,camera:{focal:50}}])
  assert.match(log.toasts[0][0],/^Close-up · Face · 1 control · Nose · width -56 · 2 Gemini calls · /)
})

test('drop gating: Gemini off, no key, side view and small face skip with a toast reason and no call',async()=>{
  const cases=[
    [{env:{GEMINI_API_KEY:'mock'}},'Gemini off'],
    [{env:{integrations:{geminiMatch:true}}},'no Gemini key or civitai login'],
    [{found:face({yaw:17})},'side view'],
    [{canthPx:40},'face too small']]
  for(const [options,reason] of cases){
    const {ctx,log}=editor()
    const {deps,fetched}=drop({answers:[say({width:['much wider','high']})],...options})
    await matchImage(ctx,{name:'p.jpg',type:'image/jpeg'},deps)
    assert.equal(fetched.length,0,reason)
    assert.equal(ctx.s.head.values?.noseWidth,undefined,reason)
    assert.ok(log.toasts[0][0].includes('Nose not fitted ('+reason+')'),log.toasts[0][0])
  }
})

test('drop: a malformed first reply leaves the nose alone and says why',async()=>{
  const {ctx,log}=editor()
  const {deps,fetched}=drop({answers:[{width:'narrower'}]})
  await matchImage(ctx,{name:'p.jpg',type:'image/jpeg'},deps)
  assert.equal(fetched.length,1)
  assert.equal(ctx.s.head.values?.noseWidth,undefined)
  assert.ok(log.toasts[0][0].includes('Nose not fitted (unreadable reply)'))
})
