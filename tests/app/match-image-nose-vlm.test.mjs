import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {crc32,deflateSync} from 'node:zlib'
import {matchImage} from '../../src/app/match-image/index.js'
import {planMatch} from '../../src/app/match-image/plan.js'
import {classify} from '../../src/app/match-image/classify.js'
import {noseBox,noseGate,applyNose,grayStretch,candidateValues,stepUnits,shuffled,rearranged,agree,fitNoseChoice,
  NOSE_YAW_LIMIT,MIN_CANTH_PX,MAX_CALLS_PER_DROP,K,SPACING_STEPS} from '../../src/app/match-image/nose.js'
import {LETTERS} from '../../src/app/match-image/nose-choice.js'
import {createMatchService} from '../../services/match.mjs'
import {face} from './fixtures/match-image.mjs'

globalThis.window??=new EventTarget()

// Deterministic random for orders.
const seeded=(seed=1)=>()=>((seed=(seed*16807)%2147483647)-1)/2147483646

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

test('candidates: K values SPACING_STEPS steps apart around the current value, shifted inside -100…100',()=>{
  assert.deepEqual([K,SPACING_STEPS],[5,2])
  assert.deepEqual(['width','tipSize','length','bridge','tipUpturn'].map(stepUnits),[23,21,43,24,37])
  assert.deepEqual(candidateValues(0,46),[-92,-46,0,46,92])
  assert.deepEqual(candidateValues(80,46),[-84,-38,8,54,100])
  assert.deepEqual(candidateValues(-100,46),[-100,-54,-8,38,84])
  // Length steps are wide: 2×43 apart would leave the range, so spacing caps at 50.
  assert.deepEqual(candidateValues(0,86),[-100,-50,0,50,100])
  assert.deepEqual(candidateValues(30,23,3),[7,30,53])
})

test('orders: a shuffle, then an order that moves every candidate ≥2 indices (5) or off its position (3)',()=>{
  const r=seeded(7)
  for(let t=0;t<300;t++){
    const a=shuffled(5,r),b=rearranged(a,r)
    assert.deepEqual([...a].sort(),[0,1,2,3,4]);assert.deepEqual([...b].sort(),[0,1,2,3,4])
    assert.ok(b.every((c,i)=>Math.abs(c-a[i])>=2),JSON.stringify([a,b]))
    const c=shuffled(3,r),d=rearranged(c,r)
    assert.ok(d.every((x,i)=>x!==c[i]))
  }
  // Fallback when the random source never yields a valid order.
  assert.deepEqual(rearranged([0,1,2,3,4],()=>0),[2,3,4,0,1])
  assert.deepEqual(rearranged([0,1,2],()=>0),[1,2,0])
})

test('agreement: same pick → its value; adjacent → halfway; two apart → skip; low or unreadable → skip',()=>{
  const v=[-92,-46,0,46,92],p=(index,confidence='high')=>({index,confidence})
  assert.deepEqual(agree(v,[p(3),p(3)]),{value:46})
  assert.deepEqual(agree(v,[p(3),p(4)]),{value:69})
  assert.deepEqual(agree(v,[p(1),p(3)]),{skipped:'picks disagree'})
  assert.deepEqual(agree(v,[p(3,'low'),p(3)]),{skipped:'unsure'})
  assert.deepEqual(agree(v,[p(3),p(3,'medium')]),{value:46})
  assert.deepEqual(agree(v,[null,p(3)]),{skipped:'unreadable reply'})
})

// A chooser that "sees" values: crops are 'v<value>'; it answers the letter
// whose candidate is closest to target[attribute].
const seer=(target,{confidence='high',log=[]}={})=>async(attribute,photo,crops)=>{
  log.push({attribute,photo,crops})
  const vals=crops.map(c=>+c.slice(1))
  let best=0
  vals.forEach((v,i)=>{if(Math.abs(v-target[attribute])<Math.abs(vals[best]-target[attribute]))best=i})
  return {choice:LETTERS[best],confidence,cached:false,cost:2}
}
const renderer=calls=>async(state,key,values)=>{calls?.push({key,values,at:state.head.values?.[key]??state.head.anatomy?.left?.[key]??0});return values.map(v=>'v'+v)}

test('applyNose writes the inspectors\' values: shape sliders and both anatomy sides',()=>{
  const s={head:{values:{noseWidth:10}}}
  const out=applyNose(s,{noseWidth:-23,bridgeSpan:24})
  assert.equal(out.head.values.noseWidth,-13)
  assert.equal(out.head.anatomy.left.bridgeSpan,24)
  assert.equal(out.head.anatomy.right.bridgeSpan,24)
  assert.equal(s.head.values.noseWidth,10,'input untouched')
  assert.equal(applyNose({head:{values:{noseWidth:90}}},{noseWidth:40}).head.values.noseWidth,100)
})

test('fit: width then length; the candidate nearest the photo wins through both orders; cap stops the rest',async()=>{
  const log=[],renders=[]
  const fit=await fitNoseChoice({state:{head:{values:{noseWidth:10}}},photo:'P',random:seeded(3),
    render:renderer(renders),choose:seer({width:60,tipSize:-50,length:-40},{log})})
  // width around 10: [-82…102] shifted to [-84,-38,8,54,100]; 54 is nearest 60.
  // length: 2×43 apart exceeds the range, so 50 apart; -50 nearest -40. Tip size is not fitted by default.
  assert.deepEqual(renders.map(r=>[r.key,r.values,r.at]),[['noseWidth',[-84,-38,8,54,100],10],['nasalDrop',[-100,-50,0,50,100],0]])
  assert.deepEqual(fit.deltas,{noseWidth:44,nasalDrop:-50})
  assert.equal(fit.state.head.values.noseWidth,54)
  assert.deepEqual([fit.requests,fit.calls,fit.cacheHits,fit.cost,fit.stop],[4,4,0,8,'done'])
  assert.equal(MAX_CALLS_PER_DROP,4)
  assert.deepEqual(fit.attributes.map(a=>[a.attribute,a.value,a.skipped]),[['width',54,null],['length',-50,null]])
  // Each attribute is asked twice, with the photo, in two different orders of the same five candidates.
  assert.deepEqual(log.map(l=>l.attribute),['width','width','length','length'])
  for(let i=0;i<4;i+=2){
    assert.equal(log[i].photo,'P')
    assert.deepEqual([...log[i].crops].sort(),[...log[i+1].crops].sort())
    assert.ok(log[i].crops.every((c,j)=>c!==log[i+1].crops[j]))
  }
  // The recorded orders map letters back to candidates.
  const w=fit.attributes[0]
  assert.deepEqual(w.picks.map(p=>w.values[p.index]),[54,54])
  assert.deepEqual(w.orders.map(o=>w.values[o[LETTERS.indexOf(w.picks[0].choice)]]),[54,w.values[w.orders[1][LETTERS.indexOf(w.picks[0].choice)]]])
})

test('fit: a position-biased model (always "A") never moves a slider',async()=>{
  for(const seed of [1,2,3,4,5,6,7,8]){
    const fit=await fitNoseChoice({state:{head:{values:{}}},photo:'P',random:seeded(seed),render:renderer(),
      choose:async()=>({choice:'A',confidence:'high'})})
    assert.deepEqual(fit.deltas,{})
    assert.deepEqual(fit.attributes.map(a=>a.skipped),['picks disagree','picks disagree'])
  }
})

test('fit: low confidence, unreadable picks, failed requests and unreadable renders',async()=>{
  const low=await fitNoseChoice({state:{head:{values:{}}},photo:'P',random:seeded(2),render:renderer(),choose:seer({width:90,tipSize:90,length:90},{confidence:'low'})})
  assert.deepEqual([low.deltas,low.attributes.map(a=>a.skipped)],[{},['unsure','unsure']])
  const blank=await fitNoseChoice({state:{head:{values:{}}},photo:'P',random:seeded(2),render:renderer(),choose:async()=>({choice:null})})
  assert.deepEqual(blank.attributes.map(a=>a.skipped),['unreadable reply','unreadable reply'])
  // Tip size stays callable when a caller asks for it and raises the cap.
  const tip=await fitNoseChoice({state:{head:{values:{}}},photo:'P',random:seeded(2),render:renderer(),attributes:['tipSize'],choose:seer({tipSize:-50})})
  assert.deepEqual(tip.deltas,{tipSpan:-42})
  const capped=await fitNoseChoice({state:{head:{values:{}}},photo:'P',random:seeded(2),render:renderer(),attributes:['width','length','tipSize'],choose:seer({width:0,length:0,tipSize:-50})})
  assert.deepEqual([capped.stop,capped.requests],['call cap',4])
  let n=0
  const failed=await fitNoseChoice({state:{head:{values:{}}},photo:'P',random:seeded(2),render:renderer(),choose:async()=>{n++;throw Error('quota')}})
  assert.deepEqual([failed.deltas,failed.stop,failed.calls,n],[{},'request failed',1,1])
  const blind=await fitNoseChoice({state:{head:{values:{}}},photo:'P',render:async()=>null,choose:()=>assert.fail('asked without renders')})
  assert.equal(blind.stop,'render not readable')
})

test('fit: refinement at half spacing around the winner, within a raised cap; cache hits are counted, not billed',async()=>{
  const renders=[]
  const fit=await fitNoseChoice({state:{head:{values:{}}},photo:'P',random:seeded(5),render:renderer(renders),refine:true,maxCalls:4,
    attributes:['width'],choose:async(...a)=>({...await seer({width:60})(...a),cached:true,cost:0})})
  // 0 → [-92,-46,0,46,92] → 46 nearest 60; then 3 candidates 23 apart around 46 → [23,46,69] → 69 nearest 60.
  assert.deepEqual(renders.map(r=>r.values),[[-92,-46,0,46,92],[23,46,69]])
  assert.deepEqual([fit.deltas,fit.requests,fit.calls,fit.cacheHits,fit.cost],[{noseWidth:69},4,0,4,0])
  // Without room in the cap there is no refinement.
  const capped=await fitNoseChoice({state:{head:{values:{}}},photo:'P',random:seeded(5),render:renderer(),refine:true,maxCalls:3,
    attributes:['width'],choose:seer({width:60})})
  assert.deepEqual([capped.deltas,capped.requests],[{noseWidth:46},2])
  // At the slider's end the reported travel is what landed.
  const end=await fitNoseChoice({state:{head:{values:{noseWidth:95}}},photo:'P',random:seeded(5),render:renderer(),attributes:['width'],choose:seer({width:100})})
  assert.deepEqual([end.deltas,end.state.head.values.noseWidth],[{noseWidth:5},100])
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
// One image per slider value (0…255 fills).
const fill=v=>(v+256)%256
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
// The fake provider answers the letter whose candidate image equals the
// photo's, else "A" (which the two orders then reject).
function drop({found=face(),photoFill,status,canthPx=100,env={GEMINI_API_KEY:'mock',integrations:{geminiMatch:true}}}={}){
  const fetched=[],renders=[]
  const service=createMatchService(env,async(url,init)=>{
    const body=JSON.parse(init.body)
    fetched.push(body)
    if(status)return new Response('{}',{status})
    const images=body.contents[0].parts.filter(p=>p.inlineData).map(p=>p.inlineData.data)
    const i=images.slice(1).indexOf(images[0])
    return Response.json({candidates:[{content:{parts:[{text:JSON.stringify({choice:LETTERS[Math.max(0,i)],confidence:'high'})}]}}]})
  })
  const deps={decode:async()=>({image:{src:'blob:photo'},release(){}}),detect:async()=>({pose:null,face:found}),
    locked:async()=>false,bodyHeight:()=>1.8,pixels:()=>({data:new Uint8ClampedArray(4),width:1,height:1}),
    compute:async(ctx,pairs,isFace,scope,o)=>({results:[{mode:'face',changed:1}],outcome:{state:{...o.base,head:{...o.base.head,jaw:9}},
      placements:[[pairs[0].key,{x:0,height:.3,camera:{focal:50}}]],changed:[{mode:'face',changed:1}],local:false}}),
    appearance:async(ctx,state)=>({state,info:{}}),
    nose:{
      status:async()=>service.status.available?{available:true}:{available:false,reason:service.status.reason==='key'?'no Gemini key or civitai login':'Gemini off'},
      choose:async(attribute,photo,candidates)=>service.choose({requestId:randomUUID(),attribute,photo,candidates}),
      photo:async()=>({crop:png(photoFill),canthPx}),
      probe:async(ctx,state,camera)=>({candidates:async(s,key,values)=>{renders.push({key,values,camera});
        return values.map(v=>png(key==='noseWidth'?fill(v):fill(v)+1))},dispose(){}})
    }}
  return {deps,fetched,renders}
}

test('drop: the real service picks the candidate equal to the photo; the result lands inside the ONE edit',async()=>{
  const {ctx,log}=editor()
  // The photo crop is the candidate rendered at noseWidth 46: the fake model answers the identical image.
  const {deps,fetched,renders}=drop({photoFill:fill(46)})
  await matchImage(ctx,{name:'p.jpg',type:'image/jpeg'},deps)
  assert.equal(log.edits.length,1)
  assert.equal(log.edits[0].before.head.values?.noseWidth,undefined,'nothing written before the edit')
  assert.equal(ctx.s.head.values?.noseWidth,46)
  assert.equal(ctx.s.head.jaw,9,'on top of the face fit')
  assert.equal(fetched.length,4)
  assert.deepEqual(renders.map(r=>r.key),['noseWidth','nasalDrop'])
  assert.deepEqual(renders[0].camera,{focal:50})
  assert.match(log.toasts[0][0],/ · Nose · width \+46 · length skipped \(picks disagree\) · 4 model calls · /)
  assert.ok(!log.toasts[0][0].includes('tip'),'tip size is not fitted, so the toast does not mention it')
})

test('drop gating: Gemini off, no credentials, side view and small face skip with a toast reason and no call',async()=>{
  const cases=[
    [{env:{GEMINI_API_KEY:'mock'}},'Gemini off'],
    [{env:{integrations:{geminiMatch:true}}},'no Gemini key or civitai login'],
    [{found:face({yaw:17})},'side view'],
    [{canthPx:40},'face too small']]
  for(const [options,reason] of cases){
    const {ctx,log}=editor()
    const {deps,fetched}=drop({photoFill:fill(46),...options})
    await matchImage(ctx,{name:'p.jpg',type:'image/jpeg'},deps)
    assert.equal(fetched.length,0,reason)
    assert.equal(ctx.s.head.values?.noseWidth,undefined,reason)
    assert.ok(log.toasts[0][0].includes('Nose not fitted ('+reason+')'),log.toasts[0][0])
  }
})

test('drop: a failing provider leaves the nose alone and says why',async()=>{
  const {ctx,log}=editor()
  const {deps,fetched}=drop({photoFill:fill(46),status:500})
  await matchImage(ctx,{name:'p.jpg',type:'image/jpeg'},deps)
  assert.equal(fetched.length,1)
  assert.equal(ctx.s.head.values?.noseWidth,undefined)
  assert.ok(log.toasts[0][0].includes('Nose not fitted (request failed)'),log.toasts[0][0])
})
