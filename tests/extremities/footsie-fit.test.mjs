import {test} from 'node:test'
import assert from 'node:assert/strict'
import {targetPositions} from '../../scripts/fit-footsie.mjs'

// A unit-scale foot pointing along Z fits twice as long along native X.
// The heel is 40 mm behind the ankle. Its UV seam has a duplicate vertex.
function synthetic(){
  const body={
    jointNames:['foot_l','ball_l'],jointBase:[10,6,1,22,1,1],
    anchor:[.06,0,.01,.26,.015,.01,.17,.06,-.01],
    uv:[1,.2,1.2,.2,1,.4,1.2,.4],baseIndex:[0,1,2,0]
  }
  const rig={
    bindJoints:[0,0,0,0,.04,0,0,0,.08],
    rest:[.01,0,.04,0,-.04,-.015,0,-.03,.085,0,-.04,-.015],
    skin:{geometry:{attributes:{uv:{array:[.5,.4,.5,.2,.6,.2,.6,.4]}}}}
  }
  return {body,rig}
}

test('native registration keeps heel position, ankle height, span, handedness and welded seams',()=>{
  const {body,rig}=synthetic()
  const points=targetPositions(body,rig,'left')
  assert.equal(points.size,3)
  const at=i=>points.get(i).map(v=>Math.round(v*1000))
  assert.deepEqual(at(0),[60,0,10])
  assert.deepEqual(at(1),[260,15,10])
  assert.deepEqual(at(2),[170,60,-10])
})

test('incompatible native UV chart and degenerate calibration are rejected',()=>{
  const {rig,body}=synthetic()
  body.jointBase[1]=0
  assert.throws(()=>targetPositions(body,rig,'left'),/Degenerate/)
  body.uv[0]=.8
  assert.throws(()=>targetPositions(body,rig,'left'),/topology/)
})
