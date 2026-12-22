import test from 'node:test'
import assert from 'node:assert/strict'
import {Color,RedFormat,NoColorSpace,RGBAFormat} from 'three'
import {packLipMap} from '../../src/lips/map.js'
import {lipTextures} from '../../src/portrait/vermilion.js'
import {complexionUniforms} from '../../src/portrait/complexion.js'

test('a personal lip map owns one linear texture, reused until changed and removed on reset',()=>{
  const a=lipTextures(),b=lipTextures(),base=a.uniform.value
  assert.notEqual(base,b.uniform.value)
  assert.equal(base.format,RedFormat)
  assert.equal(base.image.width,512)
  assert.equal(base.image.height,256)
  assert.deepEqual(base.image.data,b.uniform.value.image.data)
  const bytes=new Uint8Array(512*256*4)
  bytes.set([8,36,118,252])
  const first=packLipMap(bytes,'photo')
  a.update(first)
  const own=a.uniform.value
  assert.notEqual(own,base)
  assert.equal(own.format,RGBAFormat)
  assert.equal(own.colorSpace,NoColorSpace)
  assert.equal(own.flipY,false)
  assert.equal(own.premultiplyAlpha,false)
  assert.deepEqual(own.image.data,bytes)
  let releases=0
  own.addEventListener('dispose',()=>releases++)
  a.update(first)
  assert.equal(own,a.uniform.value)
  assert.throws(()=>a.update('bad map'),/lip map/)
  assert.equal(own,a.uniform.value)
  assert.equal(releases,0)
  b.update(first)
  assert.notEqual(own,b.uniform.value)
  a.update(packLipMap(bytes,'generated'))
  assert.equal(releases,1)
  a.uniform.value.addEventListener('dispose',()=>releases++)
  a.update(null)
  assert.equal(releases,2)
  assert.equal(a.uniform.value,base)
  assert.equal(b.uniform.value.image.data[0],8)
  base.addEventListener('dispose',()=>releases++)
  a.dispose()
  b.dispose()
  assert.equal(releases,3)
})

test('lower pigment blend and captured surface strength keep independent defaults',()=>{
  const {update,uniforms,dispose}=complexionUniforms()
  const {lowerLipTint,vermilionTint,lipControls}=uniforms
  update({lipColor:'#9e583d'})
  assert.deepEqual(lipControls.value.toArray(),[0,0,1])
  update({lipColor:'#9e583d',lipLowerColor:'#cc7777',lipLowerMix:75,lipMapStrength:40,lipMap:packLipMap(new Uint8Array(512*256*4),'photo')})
  assert.deepEqual(lipControls.value.toArray(),[.75,1,.4])
  assert.ok(vermilionTint.value.equals(new Color('#9e583d')))
  assert.ok(lowerLipTint.value.equals(new Color('#cc7777')))
  update({})
  assert.deepEqual(lipControls.value.toArray(),[0,0,1])
  dispose()
})

test('fold contrast and bounced light are independent and reset for legacy looks',()=>{
  const {update,uniforms,dispose}=complexionUniforms()
  update({lipDefinition:51,lipScattering:74})
  assert.deepEqual(uniforms.lipResponse.value.toArray(),[.74,.51])
  update({})
  assert.deepEqual(uniforms.lipResponse.value.toArray(),[0,0])
  dispose()
})
