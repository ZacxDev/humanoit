import {test} from 'node:test'
import assert from 'node:assert/strict'
import {BoxGeometry} from 'three'
import {garmentInput,solveGarments,weld} from '../../src/clothing/nedo.js'
import {bodyColliders} from '../../src/clothing/cloth-contact.js'
import {project} from '../../src/clothing/stretch-fit.js'
import {createGarment} from '../../src/clothing/wardrobe.js'

const triangle=new Float32Array([0,0,0,1,0,0,0,1,0])
const body={anchor:triangle,triangles:[0,1,2]}
const pattern={positions:new Float32Array([...triangle,0,0,0]),pins:[3,0],seams:[[0,3]],indices:[0,1,2],groups:[]}
const item=createGarment('skirt')

test('sewn particles and animated pins use one solver index and preserve both drawing vertices',()=>{
  const poses=[pattern.positions,pattern.positions.map(x=>x+.25)]
  const {input,maps}=garmentInput(body,[triangle,triangle],[{pattern,poses,item}])
  assert.deepEqual([...maps[0]],[0,1,2,0])
  assert.deepEqual(input.pins,[0])
  assert.deepEqual([...new Float32Array(Uint8Array.from(Buffer.from(input.targets,'base64')).buffer)],[0,0,0,.25,.25,.25])
  assert.equal(weld({...pattern,seams:[[0,3,{strength:0}]]}).groups.length,4)
})

test('multiple pattern garments share one collision scene with distinct attachment indices',()=>{
  const part={pattern,item,poses:[pattern.positions]}
  const {input}=garmentInput(body,[triangle],[part,part])
  assert.deepEqual(input.indices,[0,1,2,3,4,5])
  assert.deepEqual(input.pins,[0,3])
  assert.deepEqual(input.bodyIndices,[0,1,2])
})

test('missing GPU backend reports an error without attempting another solve',async t=>{
  const calls=[]
  t.mock.method(globalThis,'fetch',async path=>{
    calls.push(path)
    return Response.json({error:'Metal unavailable'},{status:503})
  })
  await assert.rejects(solveGarments({input:{}}),/Metal unavailable/)
  assert.deepEqual(calls,['/api/clothing/nedo/garment'])
})

test('in-place body updates refit the same collision tree',()=>{
  const frame={positions:triangle.slice()}
  const tree=bodyColliders(body,frame)[0].tree
  assert.ok(tree.closest(.1,.1,0,.01))
  for(let i=2;i<9;i+=3)frame.positions[i]=1
  assert.equal(bodyColliders(body,frame)[0].tree,tree)
  assert.ok(!tree.closest(.1,.1,0,.01))
  assert.ok(tree.closest(.1,.1,1,.01))
})

test('a deferred branch can win a contact, including after excluding the nearest triangle',()=>{
  // The first half has a closer box but a hole at the query. The right
  // half is slightly farther away and contains the true nearest triangle.
  const points=[]
  for(const x of [-5,-4,-3,-2,-1,0,1,2,3,4,5,6]){
    const y=x<=0?x%2?1:-2:0
    points.push(x,y,0,x+.5,y,0,x,y+.5,0)
  }
  const tree=bodyColliders({triangles:Array.from({length:points.length/3},(_,i)=>i)},
    {positions:new Float32Array(points)})[0].tree
  assert.ok(tree.closest(.375,.125,0,1))
  assert.equal(tree.face,18)
  assert.ok(!tree.closest(.375,.125,0,.625),'strict radius')
  assert.ok(tree.closest(.375,.125,0,Infinity,new Set([18])))
  assert.equal(tree.face,12)
})

test('one lookup binds each loose fold while only projecting points within reach',()=>{
  const tree=bodyColliders(body,{positions:triangle.slice()})[0].tree
  const points=new Float64Array([.25,.25,-.031,.25,.25,-.032,.25,.25,-.1])
  const contacts=new Float32Array(points.length)
  let calls=0
  const closest=tree.closest
  tree.closest=(...args)=>{calls++;return closest(...args)}
  project(tree,points,contacts)
  assert.equal(calls,3)
  assert.deepEqual([...contacts],Array(3).fill([0,.25,.25]).flat())
  assert.ok(Math.abs(points[2]-.002)<1e-12)
  assert.equal(points[5],-.032)
  assert.equal(points[8],-.1)
})

test('a deep valley lifts a neighbouring fold but leaves loose fabric and open sheets alone',t=>{
  const box=new BoxGeometry(.3,.4,.2)
  t.after(()=>box.dispose())
  const positions=box.attributes.position.array
  const tree=bodyColliders({triangles:box.index.array},{positions})[0].tree
  assert.ok(tree.encloses(0,0,0))
  assert.ok(!tree.encloses(0,0,.13))
  const raw=new Float32Array([0,.01,.053, .004,.01,.064, 0,.01,.053, .02,.01,.16])
  const live=raw.slice(),worker=raw.slice(),bindings=new Float32Array(raw.length)
  project(tree,live,bindings)
  project(tree,worker,null)
  assert.deepEqual(live,worker)
  assert.ok(live[2]>.1019)
  assert.ok(live[5]>live[2]+.003,'fold flattened or pushed inside')
  assert.equal(live[8],live[2],'split seam')
  assert.equal(live[11],raw[11])
  assert.ok(tree.closest(...live.slice(0,3),Infinity,null))
  assert.equal(bindings[0],tree.face)
  for(let i=2;i<positions.length;i+=3)positions[i]+=.3
  tree.refit()
  assert.equal(tree.encloses(0,0,0),false)
  assert.equal(tree.encloses(0,0,.3),true)
})

test('empty space between separate surfaces is outside even between opposing triangles',t=>{
  const box=new BoxGeometry(.2,.2,.1)
  t.after(()=>box.dispose())
  const p=box.attributes.position.array,n=p.length/3
  const positions=Float32Array.from([...p,...p],(v,i)=>i%3===2?v+(i<p.length?-.16:.16):v)
  const indices=box.index.array
  const tree=bodyColliders({triangles:[...indices,...indices.map(i=>i+n)]},{positions})[0].tree
  assert.equal(tree.encloses(.01,.02,0),false)
  assert.ok(tree.encloses(.01,.02,.16))
  assert.ok(tree.encloses(.01,.02,-.16))
})

test('Dynamic transports both sides of a welded seam to the first pose and keeps the pin track exact',()=>{
  // Two panels share a corner. Only one of its two render vertices is pinned.
  const panel={...pattern,pins:[3],indices:[0,1,2,3,4,5],
    positions:Float32Array.of(0,0,0,.02,0,0,0,.02,0, 0,0,0,-.02,0,0,0,-.02,0)}
  const poses=[.3,.2].map(dx=>{
    const p=panel.positions.slice()
    p[9]=dx
    return p
  })
  const original=structuredClone(poses)
  const {input,maps}=garmentInput(body,[triangle,triangle],[{pattern:panel,poses,item}])
  const decode=s=>new Float32Array(Uint8Array.from(Buffer.from(s,'base64')).buffer)
  const result=decode(input.positions)
  assert.deepEqual(decode(input.targets),Float32Array.of(.3,0,0,.2,0,0))
  assert.deepEqual([...maps[0]],[0,1,2,0,3,4])
  for(const [i,id] of maps[0].entries())for(let d=0;d<3;d++)
    assert.ok(Math.abs(result[3*id+d]-panel.positions[3*i+d]-(d?0:.3))<1e-6)
  assert.deepEqual(poses,original)
  const still=garmentInput(body,[triangle],[{pattern:panel,poses:[poses[0]],item}])
  assert.equal(decode(still.input.positions)[1*3],panel.positions[3])
})

test('rotating a cuff carries the free corner and leaves disconnected panels independent',async()=>{
  const {posePattern}=await import('../../src/clothing/pose-pattern.js')
  const rest=[0,0,0,.02,0,0,.02,.02,0,0,.02,0, 1,0,0,1,.02,0,1.02,0,0]
  const target=[.2,.1,0,.2,.12,0,.18,.12,0,0,0,0]
  const result=posePattern(rest,[0,1,2,0,2,3,4,5,6],[1,1,1,0,0,0,0],target)
  assert.deepEqual([...result.slice(0,9)],target.slice(0,9))
  assert.ok(Math.hypot(result[9]-.18,result[10]-.1,result[11])<1e-5)
  assert.deepEqual([...result.slice(12)],rest.slice(12))
})
