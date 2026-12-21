import test from 'node:test'
import assert from 'node:assert/strict'
import {footSeams,changes} from '../../scripts/fit/foot-seams.mjs'

function image(luma,alpha=()=>255){
  const width=48,height=48,data=new Uint8ClampedArray(width*height*4)
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const v=luma(x,y)
    data.set([v,v,v,alpha(x,y)],(x+y*width)*4)
  }
  return {width,height,data}
}
const ramp=x=>150+x
const shade=(center,r,depth=80)=>image(x=>ramp(x)-(Math.abs(x-center)<=r?depth:0))
const origin=shade(24,1)
function compare(a,b,options={}){
  const report=footSeams({images:[a,b],radius:11,slices:5,seams:{gap:[[24,8],[24,40]]},...options})
  return report.seams.gap
}
function close(value,target){
  assert.ok(Math.abs(value-target)<1e-8,value+' differs from '+target)
}

test('matching the shade center can widen a seam even with a brightness gradient',()=>{
  const first=compare(origin,shade(28,1)),later=compare(origin,shade(24,3,64))
  close(first.centerPx.medianDelta,4)
  close(first.widthPx.medianDelta,0)
  close(later.centerPx.medianDelta,0)
  close(later.widthPx.medianDelta,4)
  close(later.contrast.medianDelta,-16)
  assert.equal(later.rows,undefined)
})

test('worst location and normal preserve the sign when a median hides the outlier',()=>{
  const changed=image((x,y)=>170-(Math.abs(x-(y===16?21:24))<=1?80:0))
  const seam=compare(origin,changed,{details:true})
  assert.equal(seam.centerPx.n,5)
  close(seam.centerPx.medianDelta,0)
  close(seam.centerPx.worstDelta,-3)
  assert.deepEqual(seam.centerPx.at,[24,16])
  close(seam.rows[1].render.offset,-3)
  const reverse=compare(origin,changed,{seams:{gap:[[24,40],[24,8]]}})
  close(reverse.centerPx.worstDelta,3)
})

test('opaque shading cannot establish an alpha gap, while a closed cutout has a width but no center',()=>{
  const mask=(r)=>image(()=>12,(x,y)=>y===0||Math.abs(x-24)<=r?0:255)
  assert.throws(()=>compare(origin,origin,{mode:'alpha'}),/cutouts/)
  const closed=compare(mask(2),mask(-1),{mode:'alpha'})
  close(closed.widthPx.medianDelta,-5)
  assert.equal(closed.centerPx,null)
  assert.equal(closed.contrast,undefined)
  const mixed=compare(mask(2),origin)
  assert.equal(mixed.widthPx,null)
  assert.match(mixed.skipped[0].reference,/nonopaque/)
})

test('flat, clipped, doubled and incomplete samples never masquerade as perfect alignment',()=>{
  for(const [img,reason] of [[image(ramp),'low contrast'],[shade(24,9),'clipped profile'],
    [image(x=>Math.abs(x-24)===3?10:170),'multiple troughs']]){
    const r=compare(origin,img)
    assert.equal(r.widthPx,null)
    assert.equal(r.skipped.length,5)
    assert.equal(r.skipped[0].render,reason)
  }
  const edge=compare(origin,origin,{seams:{gap:[[2,4],[2,28]]}})
  assert.equal(edge.centerPx,null)
  assert.match(edge.skipped[0].render,/outside image/)
})

test('nail center drift and rotation are independent of shade measurements',()=>{
  const pair={images:[origin,origin],seams:{gap:[[24,8],[24,40]]},referenceNails:{II:[[12,4],[12,14]]}}
  assert.throws(()=>footSeams(pair),/Mark II/)
  const r=footSeams({...pair,renderNails:{II:[[20,13],[10,13]]}})
  assert.deepEqual(r.nails.II,{dx:3,dy:4,shiftPx:5,clockwiseDeg:90})
  close(r.seams.gap.widthPx.medianDelta,0)
})

test('reject mismatched crops, invalid scan settings and malformed marks',()=>{
  assert.throws(()=>compare(origin,{...origin,height:47}),/same-size/)
  for(const options of [{slices:0},{mode:'shadow'},{radius:5}])assert.throws(()=>compare(origin,origin,options),/radius/)
  for(const gap of [[[1,2],[1,2]],[[1,2],[1,NaN]],[[1,2],[1,48]],null])
    assert.throws(()=>compare(origin,origin,{seams:{gap}}),/gap/)
})

test('alignment progress highlights width regressions only on shared valid slices',()=>{
  const report=im=>({seams:{gap:compare(origin,im,{details:true})}})
  const a=report(shade(28,1)),b=report(shade(24,3))
  b.seams.gap.rows[0].render={issue:'clipped profile'}
  const {gap}=changes(a,b).seams
  assert.equal(gap.widthPx.n,4)
  close(gap.widthPx.deltaMAE,4)
  close(gap.centerPx.deltaMAE,-4)
  assert.equal(gap.tradeoff,true)
  b.seams.gap.rows[1].render={width:0,offset:null}
  assert.equal(changes(a,b).seams.gap.tradeoff,null)
  assert.equal(changes(a,report(image(ramp))).seams.gap.tradeoff,null)
})
