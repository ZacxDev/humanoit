import test from 'node:test'
import assert from 'node:assert/strict'
import {validationStats,regionalRegressions} from '../../src/precision/solve/fit.js'

function reserved(name,distances){
  return distances.map(distance=>({name,distance,hold:true}))
}

test('coverage counts include threshold ties and exclude training samples',()=>{
  const stats=validationStats([
    ...reserved('Jaw',[2,.5,1,2.01]),
    ...reserved('Chin',[.4,.51,1.01]),
    {name:'Jaw',distance:3,hold:false},
    {name:'Nose',distance:0,hold:false}
  ])
  assert.equal(stats.All.n,7)
  assert.deepEqual(stats.All.withinMm,{0.5:2,1:4,2:6})
  assert.deepEqual(stats.Jaw.withinMm,{0.5:1,1:2,2:3})
  assert.equal(stats.Jaw.p90,2.01)
  assert.equal(stats.Nose,undefined)
})

test('find the worst regional tail even when both local and pooled means improve',()=>{
  const before=validationStats([...reserved('Jaw',Array(10).fill(1)),...reserved('Chin',[.5])])
  const after=validationStats([...reserved('Jaw',[...Array(9).fill(.25),2]),...reserved('Chin',[.75])])
  assert.ok(after.All.mean<before.All.mean)
  assert.ok(after.Jaw.mean<before.Jaw.mean)
  assert.deepEqual(regionalRegressions(before,after),[
    {region:'Jaw',metric:'p90',increaseMm:1,n:10},
    {region:'Chin',metric:'mean',increaseMm:.25,n:1},
    {region:'Chin',metric:'p90',increaseMm:.25,n:1}
  ])
  assert.deepEqual(regionalRegressions(before,before),[])
})
