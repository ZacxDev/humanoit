import assert from 'node:assert/strict'
import test from 'node:test'
import {BufferGeometry,Float32BufferAttribute,Matrix4} from 'three'
import {headCoverage} from '../../scripts/precision/head-coverage.mjs'

function coverage(points,move=0){
  // Affine registration doubles the plane and seats it at z = -50 mm.
  const scan=new BufferGeometry().setIndex([0,1,2,0,2,3])
  scan.setAttribute('position',new Float32BufferAttribute([-100,-100,0,100,-100,0,100,100,0,-100,100,0],3))
  const registration={matrix:new Matrix4().makeScale(2,2,2).setPosition(0,0,-50).toArray()}
  const anchor=points.flatMap(([x,y,z])=>[x/1000,(1602+y)/1000,(55+z)/1000])
  const positions=anchor.map((v,i)=>i%3===2?v+move/1000:v)
  const report=headCoverage({data:{anchor},positions,scan,registration})
  assert.deepEqual(Array.from(scan.index.array),[0,1,2,0,2,3])
  return report
}
test('outer head checks use registered millimetres, one vote per cell, and fixed template bands',()=>{
  const result=coverage([[2,102,-50],[3,103,-49],[2,10,-124],[81,-15,-54],[-81,-15,-56],[12,0,42]],12)
  for(const [id,d] of Object.entries({Crown:12,Back:62,LeftEar:8,RightEar:6})){
    const row=result[id]
    assert.equal(row.n,1)
    for(const metric of [row.meanMm,row.p90Mm,row.maxMm])assert(Math.abs(metric-d)<1e-6)
  }
})
test('missing samples never report a perfect match',()=>{
  assert.deepEqual(coverage([[0,0,20]]).Back,{n:0,meanMm:null,p90Mm:null,maxMm:null})
})
