import test from 'node:test'
import assert from 'node:assert/strict'
import {stride} from '../../src/hair-studio/curves.js'
import {captureSilhouette,silhouetteMask} from '../../src/hair-studio/silhouette.js'

const image=(points,overrides={})=>silhouetteMask({points,w:10,h:8,depth:()=>Infinity,...overrides})
test('fitted hair mask clips off-screen lines and never joins neighboring strands',()=>{
  const points=new Float32Array(2*stride)
  for(let i=0;i<stride;i+=3){
    points.set([i?4:-1e6,2,1],i)
    points.set([i?2e6:5,6,1],i+stride)
  }
  const {mask,bounds}=image(points)
  assert.deepEqual(bounds,{left:0,right:9,top:2,bottom:6})
  assert.equal(mask.filter(Boolean).length,10)
  assert.deepEqual([...mask.slice(20,25)],Array(5).fill(255))
  assert.deepEqual([...mask.slice(65,70)],Array(5).fill(255))
})

test('silhouette respects opaque occluders, perspective depth, offscreen and missing fibers',()=>{
  const points=[1,3,1,9,3,4]
  const depth=()=>2
  assert.equal(image(points,{depth}).mask[35],0)
  assert.equal(image(points,{depth,perspective:true}).mask[35],255)
  assert.equal(image(points,{depth,perspective:true}).mask[37],0)
  assert.equal(image(points,{depth:()=>0}).bounds,null)
  assert.equal(image([4,4,-1,6,4,-1],{perspective:true}).bounds,null)
  assert.equal(image([2,11,1,5,11,3]).bounds,null)
  assert.equal(image([]).bounds,null)
  assert.equal(silhouetteMask({points,w:10,h:8,depth},3,4).bounds,null)
})

test('a failed depth read restores hair and renderer state',()=>{
  const target={},root={visible:true},hidden={material:{depthWrite:false},visible:true}
  const scene={overrideMaterial:null,background:null,traverseVisible:fn=>fn(hidden)}
  let current=target
  const renderer={getRenderTarget:()=>current,setRenderTarget:t=>{current=t},clear(){},render(){
    assert.equal(root.visible,false)
    assert.equal(hidden.visible,false)
    throw Error('capture interrupted')
  }}
  assert.throws(()=>captureSilhouette({renderer,scene},{root},10,8),/interrupted/)
  assert.equal(current,target)
  assert.equal(scene.overrideMaterial,null)
  assert.equal(scene.background,null)
  assert.equal(hidden.visible,true)
  assert.equal(root.visible,true)
})
