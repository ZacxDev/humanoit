import assert from 'node:assert/strict'
import test from 'node:test'
import {BufferGeometry,BufferAttribute} from 'three'
import {MeshBVH} from 'three-mesh-bvh'
import {HEAD} from '../../src/head/archive.js'
import {point} from '../../src/precision/solve/surface.js'
import {guardMotion} from '../../scripts/precision/guard-motion.mjs'

// Synthetic patch within the eye sample region. Only a partial blink
// reverses a triangle, so checking the two endpoints would miss it.
function fixture(drift=0){
  const n=10,anchor=new Float32Array(HEAD*3),index=[],positions=new Float32Array(n*n*3)
  for(let j=0;j<n;j++)for(let i=0;i<n;i++){
    const id=j*n+i
    anchor.set([.016+i*.003,1.592+j*.002,.112],3*id)
    point(anchor,id).toArray(positions,3*id)
    if(i&&j)index.push(id-n-1,id-n,id,id-n-1,id,id-1)
  }
  const g=new BufferGeometry()
  g.setAttribute('position',new BufferAttribute(positions,3))
  g.setIndex(index)
  const sampleHead={preset:'neutral',values:{eyeOpen:10},expression:{}}
  const head={...sampleHead,values:{eyeOpen:50,eyeWidth:5,jawWidth:18}}
  const changes={eyeOpen:40,eyeWidth:5,jawWidth:18}
  function pose(h){
    const p=anchor.slice()
    if(h.expression?.blink===.68)p[0]+=.00015*(h.values.eyeOpen-10)
    for(let i=0;i<n*n;i++)p[i*3+2]+=drift*(50-h.values.eyeOpen)
    return p
  }
  const rig={apply:(_,h)=>({head:{anchor:pose(h)}})}
  return {sampleHead,head,data:{anchor,triangles:new Uint32Array(index)},changes,pose,rig,bvh:new MeshBVH(g)}
}

test('clear an isolated mid-blink failure by restoring part of one fit delta',()=>{
  const ctx=fixture(),before=structuredClone(ctx.head)
  const {head,report}=guardMotion(ctx)
  assert.equal(report.accepted,true,report.reason)
  assert.equal(report.initialFlags,1)
  assert.equal(report.initialWorst.expression.blink,.68)
  assert.equal(report.finalFlags,0)
  assert.deepEqual(ctx.head,before)
  assert.ok(head.values.eyeOpen>10&&head.values.eyeOpen<50)
  assert.equal(report.restored.eyeOpen,head.values.eyeOpen-50)
  assert.equal(head.values.eyeWidth,5)
  assert.equal(head.values.jawWidth,18)
})

test('keep the fit when clearing the blink damages the surface',()=>{
  const ctx=fixture(.00008)
  const {head,report}=guardMotion(ctx)
  assert.equal(report.accepted,false)
  assert.match(report.reason,/budget/)
  assert.equal(ctx.head,head)
})

test('avoid touching safe poses or controls left unchanged by the fit',()=>{
  const ctx=fixture()
  const safe=guardMotion({...ctx,head:ctx.sampleHead})
  assert.equal(safe.report.initialFlags,0)
  assert.equal(safe.head,ctx.sampleHead)
  const result=guardMotion({...ctx,changes:{jawWidth:18}})
  assert.equal(result.report.accepted,false)
  assert.equal(result.head,ctx.head)
})

test('post-edit recovery only considers eye controls changed from the same identity',async()=>{
  const {editedEyes}=await import('../../scripts/precision/guard-motion.mjs')
  const base={preset:'neutral',values:{eyeOpen:12},anatomy:{left:{globeDepth:-14}}}
  const h={preset:'neutral',values:{eyeOpen:7,jawWidth:38},anatomy:{left:{globeDepth:-12},right:{globeDepth:10}}}
  assert.deepEqual(editedEyes(base,h),{eyeOpen:-5,'left.globeDepth':2,'right.globeDepth':10})
  assert.throws(()=>editedEyes(base,{...h,preset:'other'}),/same underlying/)
})
