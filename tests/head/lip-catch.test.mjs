import test from 'node:test'
import assert from 'node:assert/strict'
import {Vector3} from 'three'
import {slide} from '../../src/head/lip-catch.js'

test('slide clears the nearest crown plane and keeps tangential motion',()=>{
  // Outward normals along +Z (front) and -Y (underside), in millimetres.
  const planes=[[0,1,5],[-1,0,-2]]
  assert.deepEqual(slide(4,4,planes),[4,5.15])
  assert.deepEqual(slide(2.5,3,planes),[1.85,3])
  assert.deepEqual(slide(1,4,planes),[1,4])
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
    // Check oriented patch volume independently on the final Float32 mesh.
    const origin=new Vector3(0,1.53,.12),ids=data.triangles
    function facet(p,j){
      const point=k=>new Vector3().fromArray(p,3*ids[j+k]).sub(origin)
      const a=point(0),b=point(1),c=point(2)
      return b.sub(a).cross(c.sub(a))
    }
    let swept=0
    for(let j=0;j<ids.length;j+=3){
      if(![0,1,2].some(k=>{
        const i=3*ids[j+k]
        return i<anchor.length&&[0,1,2].some(u=>anchor[i+u]!==before[i+u])
      }))continue
      const n=facet(anchor,j),old=facet(before,j)
      assert.ok(n.dot(old)>0,'moved triangle preserves orientation')
      const a=new Vector3()
      swept+=n.dot(a.fromArray(anchor,3*ids[j]).sub(origin))-old.dot(a.fromArray(before,3*ids[j]).sub(origin))
    }
    assert.ok(Math.abs(swept)*1e9/6<.01,'signed volume change below .01 cubic mm')
    assert.deepEqual(head.previewPose(cfg)(raw).subarray(0,anchor.length),anchor)
    assert.deepEqual(fit(settings).anchor,before)
  }
})

test('connected displacement shares a target with its neighbour and respects fixed boundary pins',async()=>{
  const {relax}=await import('../../src/head/lip-catch.js')
  // Unit target weights, unit edge weights. Each node also touches a fixed vertex.
  const rows=[{target:8,links:[1,-1],pin:0},{target:0,links:[0,-1],pin:0}]
  const result=relax(rows,1)
  assert.ok(Math.abs(result[0]-3)<1e-6)
  assert.ok(Math.abs(result[1]-1)<1e-6)
  rows[1].pin=Infinity
  assert.equal(relax(rows,1)[1],0)
})
