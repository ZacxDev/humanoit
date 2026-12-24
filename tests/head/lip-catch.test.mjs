import test from 'node:test'
import assert from 'node:assert/strict'
import {catchOffset} from '../../src/head/lip-catch.js'

test('incisal catch depresses the overlapping strip and rounds the adjacent lip',()=>{
  assert.deepEqual(catchOffset(0,3,3,1),[-2.34,-2.4375])
  assert.deepEqual(catchOffset(0,-3,5,1),[0,3])
  assert.deepEqual(catchOffset(14,3,3,1),[0,0])
  assert.deepEqual(catchOffset(0,3,3,0),[0,0])
})

test('only the flagged lower lip moves, with identical preview and fitted geometry',async()=>{
  const {head,data,rest}=await import('../../scripts/precision/measure.mjs')
  const plain={expression:{smile:.55}}
  const fit=s=>head.apply(rest,s).head
  assert.deepEqual(fit({...plain,lipCatch:'L'}).anchor,fit(plain).anchor)
  for(const side of ['L','R']){
    const rawExpression={['mouthLowerLipBite'+side]:1,['mouthLowerLipRollIn'+side]:.75,['mouthUpperLipRaise'+side]:.65}
    const settings={...plain,rawExpression}
    const before=fit(settings).anchor.slice()
    const cfg={...settings,lipCatch:side}
    const {anchor,raw}=fit(cfg)
    let inward=0,outward=0
    for(let i=0;i<anchor.length;i+=3){
      const dz=anchor[i+2]-before[i+2]
      if(dz===0&&anchor[i]===before[i]&&anchor[i+1]===before[i+1])continue
      assert.ok(data.anchor[i]*(side==='L'?1:-1)>0)
      assert.ok(data.anchor[i+1]<1.537&&data.anchor[i+1]>1.517)
      inward=Math.min(inward,dz)
      outward=Math.max(outward,dz)
    }
    assert.ok(inward<-.001&&outward>.001)
    assert.deepEqual(head.previewPose(cfg)(raw).subarray(0,anchor.length),anchor)
    assert.deepEqual(fit(settings).anchor,before)
  }
})
