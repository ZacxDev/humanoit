// The mouth-width step: after the appearance step, on the state carrying the
// matched look, with the face fit's camera and the photo's own corner span.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {matchImage} from '../../src/app/match-image/index.js'
import {photoMouthRatio} from '../../src/app/match-image/mouth.js'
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

// The mouth-state step (mouth-state.js): between the appearance step and the
// width step, on the matched look, with the face camera and the photo's own
// mouth pixels; the width step then re-checks the choice.
const photoPixels={data:new Uint8ClampedArray(64*64*4).fill(200),width:64,height:64}
// A plausible mouth on the photo: corners at x ±.1, lips from y -.06 to -.15.
function withPhoto(){
  const f=smiling(),points=f.points.map(p=>({...p}))
  const outer=[61,185,40,39,37,0,267,269,270,409,291,375,321,405,314,17,84,181,91,146]
  outer.forEach((k,i)=>{const x=i<=10?-.1+.02*i:.1-.02*(i-10),h=1-(x/.1)**2;points[k]={x,y:-.1+(i<=10?.04:-.05)*h,confidence:1}})
  const inner=[78,191,80,81,82,13,312,311,310,415,308,324,318,402,317,14,87,178,88,95]
  inner.forEach((k,i)=>{const x=i<=10?-.09+.018*i:.09-.018*(i-10),h=1-(x/.09)**2;points[k]={x,y:-.1+(i<=10?.01:-.01)*h,confidence:1}})
  return {...f,points,photo:photoPixels}
}
const bite={name:'bite',expression:{smile:.9,upperLip:.5},raw:{mouthLowerLipBiteL:1,mouthLowerLipBiteR:1},before:.3,after:.1,tried:[]}
// Stand-in face parser: every pixel lips. The step must hand this same
// function to the probe and the re-check, so photo and renders read alike.
const parser=(rgba,size)=>new Uint8Array(size*size).fill(6)
function stateDeps({pick=bite,recheck={keep:true,chosen:.1,baseline:.3}}={}){
  const {deps:d,order}=deps(async(c,state,target)=>({state,result:{value:16,start:4,before:.7,after:.75,target}}),{pose:null,face:withPhoto()})
  const seen=[]
  d.mouthLabel=async()=>({label:'bite',confidence:'high'})
  d.mouthParser=async()=>parser
  d.mouthState=async(c,state,target,cam,progress,parse)=>{order.push('mouthState');seen.push({lip:state.look.lipCorners,target,cam,parse});return pick}
  d.mouthRecheck=async(c,state,target,cam,chosen,baseline,progress,parse)=>{order.push('recheck');seen.push({width:state.head.values.mouthWidth,chosen:chosen.name,baseline,parse});return recheck}
  return {d,order,seen}
}

test('mouth state runs after the appearance step and before the width step, and commits the chosen state',async()=>{
  const {ctx,log}=editor()
  ctx.s.head.expression={frown:.3};ctx.s.head.rawExpression={jawFwd:.2}
  const {d,order,seen}=stateDeps()
  await matchImage(ctx,{name:'p.jpg',type:'image/jpeg'},d)
  assert.deepEqual(order,['face','appearance','mouthState','mouth','recheck'])
  assert.equal(seen[0].lip,.7)
  assert.deepEqual(seen[0].cam,camera)
  // The photo's parse: all lips here, so no teeth and no cavity in any row.
  assert.deepEqual(seen[0].target.teeth,Array(12).fill(0))
  assert.deepEqual(seen[0].target.mouthLabel,{label:'bite',confidence:'high'})
  assert.equal(seen[0].parse,parser)
  // The re-check runs on the new width, against the expression the blendshapes
  // gave (the expression step replaced the editor's and cleared raw overrides).
  assert.deepEqual(seen[1],{width:16,chosen:'bite',baseline:{expression:{smile:.9},raw:{}},parse:parser})
  assert.deepEqual(ctx.s.head.expression,{smile:.9,upperLip:.5})
  assert.deepEqual(ctx.s.head.rawExpression,{mouthLowerLipBiteL:1,mouthLowerLipBiteR:1})
  assert.equal(log.edits,1)
  assert.match(log.toasts[0],/ · Mouth · bite · Mouth width \+12 · /)
})

test('mouth state: the detected expression comes back when the re-check at the new width prefers it',async()=>{
  const {ctx,log}=editor()
  ctx.s.head.expression={frown:.3};ctx.s.head.rawExpression={jawFwd:.2}
  const {d}=stateDeps({recheck:{keep:false,chosen:.3,baseline:.2}})
  await matchImage(ctx,{name:'p.jpg',type:'image/jpeg'},d)
  assert.deepEqual(ctx.s.head.expression,{smile:.9})
  assert.deepEqual(ctx.s.head.rawExpression,{})
  assert.match(log.toasts[0],/Mouth state kept as detected \(width changed\)/)
})

test('mouth state: kept as detected, or not probed without a photo or a registration',async()=>{
  for(const variant of ['baseline','nophoto','noplacement','noparser']){
    const {ctx,log}=editor()
    ctx.s.head.expression={frown:.3};ctx.s.head.rawExpression={jawFwd:.2}
    const {d,order}=stateDeps({pick:{kept:'baseline',before:.2,tried:[]}})
    if(variant==='nophoto')d.detect=async()=>({pose:null,face:smiling()})
    if(variant==='noparser')d.mouthParser=async()=>null
    if(variant==='noplacement'){const compute=d.compute;d.compute=async(...a)=>{const r=await compute(...a);return {...r,outcome:{...r.outcome,placements:[]}}}}
    await matchImage(ctx,{name:'p.jpg',type:'image/jpeg'},d)
    assert.deepEqual(ctx.s.head.expression,{smile:.9},variant)
    assert.deepEqual(ctx.s.head.rawExpression,{},variant)
    assert.equal(order.includes('recheck'),false,variant)
    assert.equal(order.includes('mouthState'),variant==='baseline',variant)
    assert.doesNotMatch(log.toasts[0],/Mouth · /,variant)
  }
})

test('no usable label preserves main expression, width and probe behavior without loading parser',async()=>{
  for(const value of [null,{label:'bite',confidence:'medium'},[{label:'upper',confidence:'high'},{label:'bite',confidence:'high'}],new Error('offline')]){
    const {ctx}=editor(),{d,order}=stateDeps()
    let loaded=0
    d.mouthLabel=async(...args)=>{
      assert.equal(args.length,0)
      if(value instanceof Error)throw value
      return value
    }
    d.mouthParser=async()=>{loaded++;return parser}
    const width=d.mouth
    d.mouth=(...args)=>{assert.ok(!args[5]);return width(...args)}
    await matchImage(ctx,{name:'p.jpg',type:'image/jpeg'},d)
    assert.equal(loaded,0)
    assert.deepEqual(order,['face','appearance','mouth'])
    assert.deepEqual(ctx.s.head.expression,{smile:.9})
    assert.deepEqual(ctx.s.head.rawExpression,{})
    assert.equal(ctx.s.head.values.mouthWidth,16)
  }
})

test('cached eval injection forwards only the accepted row and enables fresh width probes',async t=>{
  const {loadMouthLabels}=await import('../../scripts/qa/match-eval/mouth-labels.mjs')
  const {mkdtemp,writeFile,rm}=await import('node:fs/promises')
  const {tmpdir}=await import('node:os')
  const {join}=await import('node:path')
  const dir=await mkdtemp(join(tmpdir(),'mouth-provider-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const file=join(dir,'labels.json'),vote={label:'bite',confidence:'high',cost:2}
  await writeFile(file,JSON.stringify({run1:{a:vote},run2:{a:vote}}))
  const get=await loadMouthLabels(file)
  const {ctx}=editor(),{d,seen}=stateDeps()
  d.mouthLabel=async()=>get('a')
  const width=d.mouth
  d.mouth=(...args)=>{assert.equal(args[5],true);return width(...args)}
  await matchImage(ctx,{name:'p.jpg',type:'image/jpeg'},d)
  assert.deepEqual(seen[0].target.mouthLabel,{label:'bite',confidence:'high'})
  assert.deepEqual(ctx.s.head.rawExpression,{mouthLowerLipBiteL:1,mouthLowerLipBiteR:1})
})
