import test from 'node:test'
import assert from 'node:assert/strict'
import {fitPortraitLips,lipTraceInfo} from '../../src/lips/portrait.js'

const seam={source:'Face landmarks',confidence:.87,
  innerUpper:[[10,16],[28,14],[48,16]],innerLower:[[10,16],[28,14],[48,16]]}

test('the local portrait report distinguishes uncertain contact from an open mouth',()=>{
  const contact=lipTraceInfo({...seam,checkContact:true})
  assert.equal(contact.closed,true)
  assert.equal(contact.checkContact,true)
  assert.match(contact.warning,/shadow/)
  assert.ok(!contact.skipped)
  const parted=lipTraceInfo({...seam,innerLower:[[10,16],[28,18],[48,16]]})
  assert.equal(parted.closed,false)
  assert.equal(parted.checkContact,false)
  assert.equal(parted.warning,undefined)
})

test('a weak or missing confidence stops the automatic portrait stage',()=>{
  for(const confidence of [.49,undefined,NaN]){
    const result=lipTraceInfo({...seam,confidence})
    assert.equal(result.skipped,true)
    assert.match(result.warning,/trace/)
  }
  assert.ok(!lipTraceInfo({...seam,confidence:.5}).skipped)
})

test('batch fitting respects material and shape locks and validates the decoded source',async()=>{
  const state={engine:'epic',rig:{version:1,mode:'shapes'},look:{},head:{expression:{smile:.2}}}
  const ctx={s:state,snapshot:()=>structuredClone(state),body:{head:{}},motion:{}}
  const image={naturalWidth:0,naturalHeight:0}
  const initial=structuredClone(state)
  await assert.rejects(fitPortraitLips(ctx,image,{shape:true}),/locked/)
  await assert.rejects(fitPortraitLips(ctx,image,{shape:'false'}),/boolean/)
  await assert.rejects(fitPortraitLips(ctx,image),/clear photo/)
  await assert.rejects(fitPortraitLips(ctx,image,{signal:AbortSignal.abort()}),{name:'AbortError'})
  assert.deepEqual(state,initial)
  ctx.s.look.creatorMaterials={enabled:true,inherit:false}
  await assert.rejects(fitPortraitLips(ctx,image),/material inheritance/)
})
