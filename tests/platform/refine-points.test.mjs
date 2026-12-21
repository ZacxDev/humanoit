import test from 'node:test'
import assert from 'node:assert/strict'
import {BufferAttribute,BufferGeometry} from 'three'
import {MeshBVH} from 'three-mesh-bvh'
import {HEAD,JOINTS} from '../../src/head/archive.js'
import {precisionLayer} from '../../src/head/precision.js'
import {point,skinSamples} from '../../src/precision/solve/surface.js'
import {refinePoints} from '../../scripts/precision/refine-points.mjs'

// A patch of regularly triangulated skin exercises the real sample split,
// nearest-triangle queries and coupled interpolation without a character.
function fixture({height=43,bump=1,reverseHeld=false,badBlink=false}={}){
  const n=25,anchor=new Float32Array(3*HEAD),index=[]
  for(let j=0;j<n;j++)for(let i=0;i<n;i++){
    const id=j*n+i
    anchor.set([(i-12)*.002,1.6+height*.001+(j-12)*.002,.107],3*id)
    if(i&&j)index.push(id-n-1,id-n,id,id-n-1,id,id-1)
  }
  const data={anchor,triangles:new Uint32Array(index)}
  const center=12*n+12
  const field=precisionLayer({fit:[1,0,0,0,0,1,0,0,0,0,1,0],mask:new Float32Array(HEAD).fill(1)},anchor)
  function pose(h){
    const d=field(new Float32Array(3*(HEAD+JOINTS)),h.precision)
    return anchor.map((a,k)=>a+.01*d[k+3*JOINTS])
  }
  const head={preset:'neutral',values:{},expression:{}}
  const held=new Set(reverseHeld?skinSamples(data).filter(s=>s.hold).map(s=>s.i):[])
  const vertices=new Float32Array(n*n*3)
  for(let i=0;i<n*n;i++){
    const p=point(anchor,i),d=p.distanceTo(point(anchor,center))
    p.z+=bump*Math.exp(-d*d/125)*(held.has(i)?-1:1)
    p.toArray(vertices,3*i)
  }
  const g=new BufferGeometry()
  g.setAttribute('position',new BufferAttribute(vertices,3))
  g.setIndex(index)
  const rig={canDetail:i=>i<n*n,precisionOffset:field.offset,markers:()=>[{id:'pin',vertex:center}],
    apply(_,h){
      const p=pose(h)
      if(badBlink&&h.precision&&h.expression?.blink===.43)p[0]+=.004
      return {head:{anchor:p}}
    }}
  return {data,rig,head,pose,bvh:new MeshBVH(g)}
}

test('adaptive skin handles reduce reserved error, keep authored points and leave the source untouched',()=>{
  const ctx=fixture()
  ctx.head.precision={version:1,strength:1,points:{0:[.1,.1,0,12]}}
  const original=structuredClone(ctx.head)
  const {head,report}=refinePoints(ctx)
  assert.equal(report.accepted,true,report.reason)
  assert.ok(report.added>0&&report.added<=64)
  assert.deepEqual(ctx.head,original)
  assert.deepEqual(head.precision.points[0],original.precision.points[0])
  assert.equal(report.after.All.n,report.before.All.n)
  assert.ok(report.after.All.mean<.75*report.before.All.mean)
  assert.ok(report.peakMm<=1.5&&report.protectedMm<=.01)
  assert.equal(report.poses,117)
})

test('a reserved patch that disagrees with the training rows vetoes a tempting correction',()=>{
  const ctx=fixture({reverseHeld:true})
  const {head,report}=refinePoints(ctx)
  assert.equal(report.accepted,false)
  assert.match(report.reason,/Reserved/)
  assert.ok(report.trial.All.mean>report.before.All.mean)
  assert.equal(head,ctx.head)
})

test('a fold at a single partial blink rejects the entire candidate',()=>{
  const ctx=fixture({badBlink:true})
  const {head,report}=refinePoints(ctx)
  assert.equal(report.accepted,false)
  assert.match(report.reason,/Motion/)
  assert.equal(report.worst.expression.blink,.43)
  assert.equal(head,ctx.head)
})

test('no residual, a protected center, an inactive layer or a full layer never force a change',()=>{
  const ctx=fixture()
  const pins={...ctx.head,pins:['pin']}
  const inactive={...ctx.head,precision:{version:1,strength:0,points:{}}}
  const points=Object.fromEntries(Array.from({length:256},(_,i)=>[i,[0,0,0,12]]))
  const full={...ctx.head,precision:{version:1,strength:1,points}}
  for(const input of [fixture({bump:0}),...[pins,inactive,full].map(head=>({...ctx,head}))]){
    const {head,report}=refinePoints(input)
    assert.equal(report.accepted,false,report.reason)
    assert.equal(report.added,0)
    assert.equal(head,input.head)
  }
})
