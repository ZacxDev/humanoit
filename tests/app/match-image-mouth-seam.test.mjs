import test from 'node:test'
import assert from 'node:assert/strict'
import {variants,seam,toothBand} from '../../scripts/qa/match-eval/seam.js'

test('frozen seam trials preserve width, corner lifts, pull and all unrelated channels',()=>{
  const rest={smile:.51,puff:.12}
  const expression={...rest,jawOpen:.2,upperLip:.3,lowerLip:.1,stretch:.14}
  const raw={mouthCornerUpL:.75,mouthCornerUpR:1}
  const h={expression,rawExpression:raw,values:{mouthWidth:-14}}
  const copy=structuredClone(h)
  const rows=variants(h).map(r=>r.head)
  assert.deepEqual(rows.map(r=>r.expression),[expression,rest,
    {...rest,upperLip:.3,lowerLip:.1,stretch:.14},{...rest,jawOpen:.2,stretch:.14},rest,rest])
  assert.deepEqual(rows.map(r=>r.rawExpression),[raw,raw,raw,raw,
    {...raw,mouthUpperLipRaiseL:.2},{...raw,mouthUpperLipRaiseR:.2}])
  assert.ok(rows.every(r=>r.values.mouthWidth===-14))
  assert.deepEqual(h,copy)
})

test('seven signed heights survive roll and mirror retry in screen order',()=>{
  for(const retry of [false,true]){
    const points=[]
    const put=(id,x,y)=>points[id]={x:-y,y:x,confidence:1}
    put(33,retry?8:0,3);put(263,retry?0:8,3)
    put(61,retry?8:0,1)
    // Level mouth baseline, rotated 90 degrees in the detector frame.
    put(291,retry?0:8,1)
    const upper=[80,81,82,13,312,311,310],lower=[88,178,87,14,317,402,318]
    for(let i=0;i<7;i++){
      const j=retry?6-i:i
      put(upper[j],i+1,i-1)
      put(lower[j],i+1,0)
    }
    const result=seam({points,retry})
    assert.deepEqual(result.gaps,[-.125,0,.125,.25,.375,.5,.625])
    assert.equal(result.corners.L,0)
    points[13].confidence=0
    assert.equal(seam({points,retry}),null)
  }
})

test('all crowns, area-weighted centroid and anatomical sides include rotated pixels',()=>{
  const frame={x:0,y:0,dx:1,dy:0}
  const rect={x:0,y:0,w:4,h:4}
  const mask=Uint8Array.of(1,3,2,2, 0,0,0,0, 0,0,0,0, 0,0,0,0)
  assert.deepEqual(toothBand(mask,rect,4,4,frame,0),
    {pixels:3,L:2,R:1,centroidY:.375,leftFraction:2/3,centroid:1/24,span:1})
  assert.equal(toothBand(mask,rect,4,4,frame,1).span,.25)
  assert.equal(toothBand(mask,rect,4,4,{...frame,dx:0,dy:1},2).L,2)
  assert.deepEqual(toothBand(new Uint8Array(16),rect,4,4,frame,0),
    {pixels:0,L:0,R:0,centroidY:null,leftFraction:null,centroid:null,span:0})
})

test('fixed stations interpolate upper and lower contours separately with roll and retry',async()=>{
  const {fixedGaps}=await import('../../scripts/qa/match-eval/seam.js')
  for(const retry of [false,true]){
    const points=[]
    const put=(id,x,y)=>points[id]={x:-y,y:x,confidence:1}
    const upper=[78,191,80,81,82,13,312,311,310,415,308]
    const lower=[78,95,88,178,87,14,317,402,318,324,308]
    for(let i=0;i<=10;i++){
      const j=retry?10-i:i
      const x=(i-5)*.8
      put(upper[j],x,i===0||i===10?0:4+x)
      put(lower[j],x*.99,0)
    }
    put(61,retry?4:-4,0);put(291,retry?-4:4,0)
    const result=fixedGaps({points,retry})
    assert.deepEqual(result.map(v=>+v.toFixed(4)),[.125,.25,.375,.5,.625,.75,.875])
    points[13].confidence=0
    assert.equal(fixedGaps({points,retry}),null)
  }
})
