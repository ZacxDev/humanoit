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
