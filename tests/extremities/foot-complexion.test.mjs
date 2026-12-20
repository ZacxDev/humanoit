import test from 'node:test'
import assert from 'node:assert/strict'
import {Vector2,Vector4,DataArrayTexture} from 'three'
import {installFootComplexion,footComplexion,complexionSize} from '../../src/extremities/foot-complexion.js'
import {coveredFootDetail} from '../../src/extremities/foot-detail.js'
import {updateFootFinish} from '../../src/extremities/foot-skin.js'
import {createLayers} from '../../src/skin/texture-layers.js'
import {createOverrides} from '../../src/studio/overrides.js'
import {applyFeet,captureFeet,validateFeet} from '../../src/extremities/foot-presets.js'

test('the optional UV field is never requested implicitly or embedded in an identity',()=>{
  const left={left:{studySkin:65}},target=new Vector2()
  assert.equal(footComplexion(left),undefined)
  assert.throws(()=>installFootComplexion(new ArrayBuffer(17)),/Invalid fitted complexion/)
  const bytes=new ArrayBuffer(4*complexionSize**2)
  installFootComplexion(bytes)
  assert.equal(footComplexion(left).buffer,bytes)
  assert.equal(footComplexion({left:{studySkin:0}}),undefined)
  assert.equal(footComplexion(undefined),undefined)
  const identity=validateFeet(JSON.parse(JSON.stringify(captureFeet({look:{footDetail:left}}))))
  const state={look:{},digits:{left:{},right:{}}}
  applyFeet(state,identity)
  assert.equal(state.look.footDetail.left.studySkin,65)
  updateFootFinish(new Vector4(),state.look.footDetail,null,null,target)
  assert.deepEqual(target.toArray(),[.65,0])
  updateFootFinish(new Vector4(),null,null,null,target)
  assert.deepEqual(target.toArray(),[0,0])
  assert.doesNotMatch(JSON.stringify(identity),/complexion\.bin|ArrayBuffer/)
})

test('pigment and signed relief coexist with custom layers and the ordinary UV path is restored',()=>{
  const layer=createLayers()
  const source=new Uint8Array(4*4*4).fill(52)
  const atlas=new Uint8Array([12,30,88,0,32,30,66,124,59,30,33,241,56,70,54,12])
  const map=new DataArrayTexture(source,4,4,1)
  layer.use({indices:{mapChestNormal:0},map})
  layer.update(.54,atlas)
  const {customLayers,customChest,customBlend,footLayer}=layer.uniforms
  assert.equal(customLayers.value.image.depth,2)
  assert.equal(customBlend.value,.54)
  assert.equal(footLayer.value,1)
  assert.deepEqual(customChest.value.toArray(),[-1,0,-1])
  const texture=customLayers.value,pixels=texture.image.data
  assert.deepEqual(pixels.slice(0,source.length),source)
  assert.deepEqual(pixels.slice(source.length,source.length+4),atlas.slice(0,4))
  assert.deepEqual(pixels.slice(-4),atlas.slice(-4))
  layer.update(.38,atlas)
  assert.equal(customLayers.value,texture)
  let freed=0
  texture.addEventListener('dispose',()=>freed++)
  layer.update(.55)
  assert.equal(customLayers.value,map)
  assert.equal(footLayer.value,-1)
  assert.equal(freed,1)
  layer.dispose()
  assert.equal(customLayers.value,null)
})

test('a fitted foot requests split UVs without turning on other texture overrides',()=>{
  const layers=createOverrides(),look={shade:'studio',textureOverrides:false}
  layers.update(look,new Uint8Array(16))
  assert.equal(layers.enabled,true)
  assert.equal(layers.uniforms.customBlend.value,0)
  assert.deepEqual(layers.uniforms.customFace.value.toArray(),[0,0,0,0])
  assert.equal(layers.uniforms.footLayer.value,0)
  layers.update(look)
  assert.equal(layers.enabled,false)
  assert.equal(layers.uniforms.customLayers.value,null)
  layers.dispose()
})

test('body fat attenuates relief without rewriting the local cushion or overriding a side lock',()=>{
  const settings={left:{cushion:30,tendon:120},right:{cushion:20}}
  assert.equal(coveredFootDetail(settings,{footFat:0}),settings)
  const more=coveredFootDetail(settings,{footFat:50,right:{footFat:0}})
  assert.equal(more.left.cushion,65)
  assert.equal(more.left.tendon,120)
  assert.equal(more.right,settings.right)
  const less=coveredFootDetail(settings,{footFat:-50})
  assert.equal(less.left.cushion,15)
  assert.equal(less.right.cushion,10)
  assert.equal(settings.left.cushion,30)
  assert.equal(coveredFootDetail(null,{footFat:70}),null)
})
