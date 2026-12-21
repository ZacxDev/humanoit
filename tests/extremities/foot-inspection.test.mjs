import test from 'node:test'
import assert from 'node:assert/strict'
import {inspectionSurface} from '../../src/extremities/foot-inspection.js'

const body={
  anchor:new Float32Array([-.1,0,0,.09,0,0,.092,.001,0,.096,.003,0,.1,.23,0]),
  triangles:[0,1,2,1,2,3,2,3,4],
  jointNames:['bigtoe_01_l','indextoe_01_l','middletoe_01_l','foot_l'],
  jointIds:[3,0,1,2,3],offsets:[0,1,2,3,4]
}

test('Inspector keeps anatomical side through crossings and reads live pressure',()=>{
  const skin=inspectionSurface(body,'left')
  const pose=body.anchor.slice()
  pose[3]=-.02
  skin.update(pose)
  assert.deepEqual([...skin.indices],[0,1,2])
  assert.equal(skin.positions[0],pose[3])
  const frame={footPressure:[1,.7,.5,.25,1]}
  const field=skin.measure('pressure',frame)
  assert.equal(field.peak,.7)
  assert.equal(skin.values[1],.5)
  assert.equal(skin.measure('pressure',{}).pressure,false)
  assert.equal(skin.values[0],1)
  assert.ok(Math.abs(skin.values[1]-.8)<1e-6)
})

test('Samples toe spacing on the displayed surface in millimetres',()=>{
  const skin=inspectionSurface(body,'left')
  skin.update(body.anchor)
  const {gaps}=skin.measure('clearance',{})
  assert.ok(Math.abs(gaps[0]-Math.sqrt(5))<.00001)
  assert.ok(Math.abs(gaps[1]-Math.sqrt(20))<.00001)
  assert.equal(gaps[2],Infinity)
  assert.ok(skin.values[0]>skin.values[2])
})

test('The fitted chart can extend up the calf without changing the foot framing set',()=>{
  const skin=inspectionSurface(body,'left',new Uint32Array([1,2,3,4,3]))
  skin.update(body.anchor)
  assert.deepEqual([...skin.indices],[0,1,2,1,2,3])
  assert.deepEqual(skin.foot,[0,1,2])
  assert.equal(skin.positions[10],body.anchor[13])
})
