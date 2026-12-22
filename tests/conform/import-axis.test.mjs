import test from 'node:test'
import assert from 'node:assert/strict'
import {buildTarget,registrationDefaults} from '../../src/conform/custom-target.js'
import {readOBJ} from '../../src/conform/geometry.js'

const b={base:new Float32Array(54412*3)}
b.base.set([-90,0,0,90,175,0])
function mesh(scale,zUp=true){
  // Deliberately wider than tall to simulate outstretched arms.
  const points=[[-95,0,-16.35],[95,0,-16.35],[0,175,16.35]]
  return readOBJ(points.map(([x,y,z])=>'v '+(zUp?[x,-z,y]:[x,y,z]).map(v=>v*scale).join(' ')).join('\n')+'\nf 1 2 3')
}
test('custom OBJ registration resolves Z or Y up independently of centimetres, metres and millimetres',()=>{
  for(const zUp of [true,false])for(const scale of [1,.01,10]){
    const input=mesh(scale,zUp)
    const t=buildTarget(b,input,null,registrationDefaults())
    assert.equal(t.up,zUp?'z':'y')
    assert.equal(t.unit,1/scale)
    assert.equal(t.cm,175)
    assert.ok(Math.abs(t.spans[2]-32.7)<.001)
    assert.deepEqual(input.positions,mesh(scale,zUp).positions)
  }
})
test('explicit axis, height and GLB frame remain authoritative',()=>{
  const input=mesh(1)
  const y=buildTarget(b,input,null,{...registrationDefaults(),up:'y'})
  assert.ok(Math.abs(y.cm-32.7)<.001)
  const glb=buildTarget(b,{...input,format:'GLB'},null,registrationDefaults())
  assert.equal(glb.up,'y')
  assert.equal(glb.cm,y.cm)
  const resized=buildTarget(b,input,null,{...registrationDefaults(),height:165})
  assert.equal(resized.nativeHeight,175)
  assert.equal(resized.cm,165)
})
