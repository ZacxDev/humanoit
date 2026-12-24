// The mouth-width step: after the appearance step, on the state carrying the
// matched look, with the face fit's camera and the photo's own corner span.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {matchImage,MOUTH_PICKER_TURN} from '../../src/app/match-image/index.js'
import {photoMouthRatio} from '../../src/app/match-image/mouth.js'
import {mouthGeometry} from '../../src/app/match-image/mouth-poses.js'
import {face} from './fixtures/match-image.mjs'

globalThis.window??=new EventTarget()

function editor(){
  const s={engine:'epic',name:'T',attachments:{},head:{values:{mouthWidth:4}},look:{skin:'#a',lipCorners:0},angles:{},pose:'a',targets:{}}
  const log={edits:0,toasts:[]}
  const ctx={s,loading:false,pending:null,motion:{active:false},fixed:false,dom:{busy:{textContent:''}},
    snapshot:()=>structuredClone(ctx.s),async task(_,fn){ctx.loading=true;try{return await fn()}finally{ctx.loading=false}},
    edit(write){log.edits++;write(ctx.s)},notify:(...a)=>log.toasts.push(a[0])}
  return {ctx,log}
}
// A smiling face: the shape fit drops the lip corners, so the mouth has a target.
const smiling=()=>({...face(),blendshapes:{mouthSmileLeft:.9,mouthSmileRight:.9}})
const camera={yaw:1,pitch:2,distance:3}
function deps(mouth,found={pose:null,face:smiling()}){
  const order=[]
  return {order,deps:{decode:async()=>({image:{},release(){}}),detect:async()=>found,locked:async()=>false,bodyHeight:()=>1.8,
    pixels:()=>({data:new Uint8ClampedArray(4),width:1,height:1}),hairStyles:async()=>[],groomFor:async()=>null,
    compute:async(_,[pair],isFace,scope,{base})=>{order.push('face')
      return {results:[{mode:'face',changed:1}],outcome:{state:base,placements:[[pair.key,{x:0,height:.3,camera}]],changed:[{mode:'face',changed:1}]}}},
    appearance:async(_,state)=>{order.push('appearance')
      return {state:{...state,look:{...state.look,lipCorners:.7}},info:{skin:{changed:1}}}},
    ...(mouth?{mouth:async(...a)=>{order.push('mouth');return mouth(...a)}}:{})}}
}

test('mouth width runs after the appearance step, on the matched look, with the face camera and photo span',async()=>{
  const {ctx,log}=editor()
  const seen=[]
  const {deps:d,order}=deps(async(c,state,target,cam)=>{
    seen.push({lip:state.look.lipCorners,start:state.head.values.mouthWidth,target,cam})
    return {state,result:{value:16,start:4,before:.7,after:.75,target}}
  })
  await matchImage(ctx,{name:'p.jpg',type:'image/jpeg'},d)
  assert.deepEqual(order,['face','appearance','mouth'])
  assert.deepEqual(seen,[{lip:.7,start:4,target:photoMouthRatio(smiling().points),cam:camera}])
  assert.equal(ctx.s.head.values.mouthWidth,16)
  assert.equal(log.edits,1)
  assert.match(log.toasts[0],/ · Mouth width \+12 · /)
})

test('mouth width: not probed when the face fit registered no camera',async()=>{
  const {ctx,log}=editor()
  const {deps:d}=deps(async()=>assert.fail('probed without a registration'))
  const compute=d.compute
  d.compute=async(...a)=>{const r=await compute(...a);return {...r,outcome:{...r.outcome,placements:[]}}}
  await matchImage(ctx,{name:'p.jpg',type:'image/jpeg'},d)
  assert.equal(ctx.s.head.values.mouthWidth,4)
  assert.doesNotMatch(log.toasts[0],/Mouth width/)
})

test('mouth width: no change when the fit keeps the start, when the mouth is not posed, or without the dependency',async()=>{
  for(const [mouth,found] of [[async()=>null,undefined],[async()=>assert.fail('not posed'),{pose:null,face:{...face(),blendshapes:{}}}],[null,undefined]]){
    const {ctx,log}=editor()
    const {deps:d}=deps(mouth,found)
    await matchImage(ctx,{name:'p.jpg',type:'image/jpeg'},d)
    assert.equal(ctx.s.head.values.mouthWidth,4)
    assert.doesNotMatch(log.toasts[0],/Mouth width/)
  }
})

// The mouth picker (match-image/mouth-picker.js) is offered after the commit,
// with the face fit's camera, the photo's mouth geometry and the width fit's
// start and target. Nothing about the match itself depends on it.
const widthFit=async(c,state,target)=>({state,result:{value:16,start:4,before:.7,after:.75,target}})
test('mouth picker: offered once after the commit, with the camera, the photo geometry and the width fit start and target',async()=>{
  const {ctx}=editor()
  const offers=[]
  ctx.dom.mouthPicker={offer:o=>offers.push(o)}
  const {deps:d}=deps(widthFit)
  await matchImage(ctx,{name:'p.jpg',type:'image/jpeg'},d)
  assert.equal(offers.length,1)
  const [o]=offers
  assert.deepEqual([o.camera,o.start,o.widthTarget,o.photo],[camera,4,photoMouthRatio(smiling().points),mouthGeometry(smiling().points)])
  assert.deepEqual(o.state,ctx.s)
  assert.notEqual(o.state,ctx.s)
  assert.equal(o.state.head.values.mouthWidth,16)
})

test('mouth picker: no width step leaves start at the committed width; not offered without a frontal face registration',async()=>{
  for(const [variant,expect] of [['nowidth',{start:4,widthTarget:null}],['turned',null],['noplacement',null],['nocamera',{start:4,widthTarget:photoMouthRatio(smiling().points)}]]){
    const {ctx}=editor()
    const offers=[]
    ctx.dom.mouthPicker={offer:o=>offers.push(o)}
    const {deps:d}=deps(variant==='nowidth'?null:widthFit)
    const compute=d.compute
    if(variant==='turned')d.compute=async(...a)=>{const r=await compute(...a);return {...r,outcome:{...r.outcome,placements:[[r.outcome.placements[0][0],{x:0,height:.3,camera:{yaw:16,pitch:0,distance:3}}]]}}}
    // A face placement need not carry a camera (the width fit then renders from the default).
    if(variant==='nocamera')d.compute=async(...a)=>{const r=await compute(...a);return {...r,outcome:{...r.outcome,placements:[[r.outcome.placements[0][0],{x:0,height:.3}]]}}}
    if(variant==='noplacement')d.compute=async(...a)=>{const r=await compute(...a);return {...r,outcome:{...r.outcome,placements:[]}}}
    await matchImage(ctx,{name:'p.jpg',type:'image/jpeg'},d)
    assert.deepEqual(offers.map(({start,widthTarget})=>({start,widthTarget}))[0]??null,expect,variant)
  }
})

// Invariant guard: main's match result is the same with the picker present
// as without it (the picker only reads the committed state).
test('mouth picker: the match commits the same state, edits and toast with or without the picker',async()=>{
  const runs=[]
  for(const picker of [false,true]){
    const {ctx,log}=editor()
    if(picker)ctx.dom.mouthPicker={offer(){}}
    const {deps:d,order}=deps(widthFit)
    const run=await matchImage(ctx,{name:'p.jpg',type:'image/jpeg'},d)
    const {mouthChoices,...rest}=run
    runs.push(JSON.stringify({s:ctx.s,log,order,rest}))
  }
  assert.equal(runs[0],runs[1])
})

test('mouth picker: offered up to and including a 15 degree turn or tilt of the face camera, either way, and not past it',async()=>{
  assert.equal(MOUTH_PICKER_TURN,15)
  const offered=[]
  for(const cam of [{yaw:15,pitch:0},{yaw:-15,pitch:15},{yaw:0,pitch:-15},{yaw:15.01,pitch:0},{yaw:0,pitch:15.01},{yaw:-15.01,pitch:0},{yaw:0,pitch:-16}]){
    const {ctx}=editor()
    const offers=[]
    ctx.dom.mouthPicker={offer:o=>offers.push(o)}
    const {deps:d}=deps(widthFit)
    const compute=d.compute
    d.compute=async(...a)=>{const r=await compute(...a);return {...r,outcome:{...r.outcome,placements:[[r.outcome.placements[0][0],{x:0,height:.3,camera:{...cam,distance:3}}]]}}}
    await matchImage(ctx,{name:'p.jpg',type:'image/jpeg'},d)
    offered.push(offers.length)
  }
  assert.deepEqual(offered,[1,1,1,0,0,0,0])
})

test('experiment 0 trace leaves the complete ordinary fit and picker offer unchanged',async()=>{
  async function fit(tracing){
    const {ctx,log}=editor(),{deps:d}=deps(widthFit)
    const stages=[],offers=[]
    ctx.dom.mouthPicker={offer:o=>offers.push(o)}
    d.nose=async()=>({skipped:'control'})
    if(tracing)d.traceStage=(region,head)=>stages.push([region,head.expression?.smile,head.values?.mouthWidth])
    const result=await matchImage(ctx,{name:'p.jpg',type:'image/jpeg'},d)
    return {stages,ordinary:{result,state:ctx.s,log,offers}}
  }
  const control=await fit(false),observed=await fit(true)
  assert.deepEqual(observed.ordinary,control.ordinary)
  assert.deepEqual(observed.stages.filter(([k])=>['face','appearance','mouth','nose'].includes(k)),[
    ['face',.9,4],['appearance',.9,4],['mouth',.9,16],['nose',.9,16]
  ])
})

test('a mild corner target is only sent after this photo mapped an expression',async()=>{
  for(const mapped of [false,true]){
    const {ctx}=editor()
    ctx.s.head.expression={smile:.8}
    const f=face()
    f.blendshapes={mouthSmileLeft:.04,mouthSmileRight:.04,browInnerUp:mapped ? .3 : 0}
    const p=(x,y)=>({x,y,confidence:1})
    Object.assign(f.points,{33:p(-.2,.1),263:p(.2,.1),61:p(-.1,.01),291:p(.1,.01),13:p(0,0),14:p(0,0)})
    const {deps:d}=deps(null,{face:f})
    const compute=d.compute,seen=[]
    d.compute=async(...a)=>{seen.push(a[4].smileTarget?.mild);return compute(...a)}
    await matchImage(ctx,{name:'p.jpg',type:'image/jpeg'},d)
    assert.deepEqual(seen,[mapped?true:undefined])
    assert.deepEqual(ctx.s.head.expression,mapped?{browInner:.3}:{smile:.8})
  }
})

test('a pull-only result reports scaling and a one-sided lift reports fitted corners',async()=>{
  for(const lift of [[0,0],[0,.1]]){
    const {ctx,log}=editor(),{deps:d}=deps(null)
    const compute=d.compute
    d.compute=async(...a)=>{
      const r=await compute(...a)
      r.results[0].smile={scale:.75,lift}
      return r
    }
    await matchImage(ctx,{name:'p.jpg',type:'image/jpeg'},d)
    assert.match(log.toasts[0],lift[1]?/Smile corners fitted/:/Smile ×0\.75/)
  }
})

test('post-smile eye refinement sees the applied look and commits only accepted channels',async()=>{
  const {ctx,log}=editor(),{deps:d}=deps(null)
  const seen=[]
  d.appearance=async(_,state)=>({state:{...state,look:{...state.look,skinLidRed:-100}},info:{skin:{changed:1}}})
  d.eyes=async(_,state,photo,cam)=>{
    seen.push([state.look.skinLidRed,state.head.expression.smile,cam.yaw])
    return {tint:{skinLidRed:-50,skinEyeRed:-35},anatomy:{left:{lidLower:25},right:{lidLower:25}}}
  }
  await matchImage(ctx,{name:'p.jpg',type:'image/jpeg'},d)
  assert.deepEqual(seen,[[-100,.9,1]])
  assert.deepEqual([ctx.s.look.skinLidRed,ctx.s.look.skinEyeRed,ctx.s.head.anatomy.left.lidLower],[-50,-35,25])
  assert.equal(log.edits,1)
})
