// The nose step in the photo match: after the appearance (and mouth) steps, on the state carrying the matched look,
// with the face fit's camera; a fitted change goes through the sliders' setters in the one undoable edit; a skip or
// a failure leaves the nose unchanged with no error and no toast entry.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {matchImage} from '../../src/app/match-image/index.js'
import {face} from './fixtures/match-image.mjs'

globalThis.window??=new EventTarget()

function editor(){
  const s={engine:'epic',name:'T',attachments:{},head:{values:{noseWidth:5,noseLength:-10}},look:{skin:'#a'},angles:{},pose:'a',targets:{}}
  const log={edits:0,toasts:[]}
  const ctx={s,loading:false,pending:null,motion:{active:false},fixed:false,dom:{busy:{textContent:''}},
    snapshot:()=>structuredClone(ctx.s),async task(_,fn){ctx.loading=true;try{return await fn()}finally{ctx.loading=false}},
    edit(write){log.edits++;write(ctx.s)},notify:(...a)=>log.toasts.push(a[0])}
  return {ctx,log}
}
const camera={yaw:1,pitch:2,distance:3}
function deps(nose,found={pose:null,face:face()}){
  const order=[]
  return {order,deps:{decode:async()=>({image:{photo:true},release(){}}),detect:async()=>found,locked:async()=>false,bodyHeight:()=>1.8,
    pixels:()=>({data:new Uint8ClampedArray(4),width:1,height:1}),hairStyles:async()=>[],groomFor:async()=>null,
    compute:async(_,[pair],isFace,scope,{base})=>{order.push('face')
      return {results:[{mode:'face',changed:1}],outcome:{state:base,placements:[[pair.key,{x:0,height:.3,camera}]],changed:[{mode:'face',changed:1}]}}},
    appearance:async(_,state)=>{order.push('appearance')
      return {state:{...state,look:{...state.look,skin:'#b'}},info:{skin:{changed:1}}}},
    ...(nose?{nose:async(...a)=>{order.push('nose');return nose(...a)}}:{})}}
}

test('nose fit runs after the appearance step, on the matched look, with the face camera, the photo and its face',async()=>{
  const {ctx,log}=editor()
  const seen=[]
  const {deps:d,order}=deps(async(c,state,cam,image,f)=>{
    seen.push({skin:state.look.skin,start:[state.head.values.noseWidth,state.head.values.noseLength],cam,image,points:f.points.length})
    return {dx:[7,0,-12],start:[5,-10,0],x:[12,-10,-12]}
  })
  await matchImage(ctx,{name:'p.jpg',type:'image/jpeg'},d)
  assert.deepEqual(order,['face','appearance','nose'])
  assert.deepEqual(seen,[{skin:'#b',start:[5,-10],cam:camera,image:{photo:true},points:face().points.length}])
  assert.equal(ctx.s.head.values.noseWidth,12)
  assert.equal(ctx.s.head.values.noseLength,-10)
  assert.equal(ctx.s.head.values.tipAngle,-12)
  assert.equal(log.edits,1)
  assert.match(log.toasts[0],/ · Nose shape · 2 sliders · /)
})

test('nose fit: a skip (no models, no change) or a failure leaves the nose as it was, with no error and no note',async()=>{
  for(const nose of [async()=>({skipped:'nose models not installed'}),async()=>({skipped:'nose unchanged'}),
    async()=>{throw Error('wasm failed')},null]){
    const {ctx,log}=editor()
    const {deps:d}=deps(nose)
    await matchImage(ctx,{name:'p.jpg',type:'image/jpeg'},d)
    assert.equal(ctx.s.head.values.noseWidth,5)
    assert.equal(ctx.s.head.values.noseLength,-10)
    assert.equal(ctx.s.look.skin,'#b','the rest of the match still applies')
    assert.equal(log.edits,1)
    assert.doesNotMatch(log.toasts[0],/Nose|failed|wasm/)
  }
})

test('nose fit: a render lost mid-fit (WebGL context) leaves the nose as it was, commits the rest, and the toast says so',async()=>{
  const {ctx,log}=editor()
  const {deps:d}=deps(async()=>({skipped:'3D view lost during the fit (WebGL context lost)',notice:true}))
  await matchImage(ctx,{name:'p.jpg',type:'image/jpeg'},d)
  assert.deepEqual([ctx.s.head.values.noseWidth,ctx.s.head.values.noseLength,ctx.s.head.values.tipAngle],[5,-10,undefined])
  assert.equal(ctx.s.look.skin,'#b','the rest of the match still applies')
  assert.equal(log.edits,1)
  assert.match(log.toasts[0],/ · Nose shape skipped · 3D view lost during the fit \(WebGL context lost\) · /)
})

test('nose fit: not run when the face fit registered no camera',async()=>{
  const {ctx,log}=editor()
  // A call counter, not assert.fail: the step's own catch would swallow a throw.
  let calls=0
  const {deps:d}=deps(async()=>{calls++;return {dx:[7,0,0]}})
  const compute=d.compute
  d.compute=async(...a)=>{const r=await compute(...a);return {...r,outcome:{...r.outcome,placements:[]}}}
  await matchImage(ctx,{name:'p.jpg',type:'image/jpeg'},d)
  assert.equal(calls,0)
  assert.equal(ctx.s.head.values.noseWidth,5)
  // ...and the match still finishes with its own summary, not a failure from the missing registration.
  assert.match(log.toasts[0],/Appearance skipped · face not registered/)
  assert.doesNotMatch(log.toasts[0],/Nose|failed/)
})

test('nose fit: Escape during the fit cancels the whole match and commits nothing',async()=>{
  // A fresh window: Node's EventTarget does not remove a listener added with a boolean capture flag
  // (progress.js: addEventListener('keydown',escape,true)), so an earlier match's stale listener would take the
  // Escape and stop its propagation. Browsers remove it; this is a test-environment workaround only.
  globalThis.window=new EventTarget()
  const {ctx,log}=editor()
  const escape=()=>{const e=new Event('keydown');Object.defineProperty(e,'key',{value:'Escape'});window.dispatchEvent(e)}
  const seen=[]
  const {deps:d}=deps(async(c,state,cam,image,face,progress)=>{
    await progress('Fitting the nose shape · 1/25',true)
    seen.push(ctx.dom.busy.textContent)
    escape()
    await progress('Fitting the nose shape · 2/25',true)
    return {dx:[7,0,0]}
  })
  await matchImage(ctx,{name:'p.jpg',type:'image/jpeg'},d)
  assert.deepEqual(seen,['Fitting the nose shape · 1/25 · Esc to cancel'])
  assert.equal(log.edits,0)
  assert.equal(ctx.s.head.values.noseWidth,5)
  assert.equal(ctx.s.look.skin,'#a')
  assert.deepEqual(log.toasts,['Photo match cancelled.'])
})
