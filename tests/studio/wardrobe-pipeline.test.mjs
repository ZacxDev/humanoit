import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import test from 'node:test'
import {templateOptions} from '../clothing/project-geometry-fixture.mjs'
import {BufferGeometry,Group,Mesh,ShaderLib} from 'three'
import {resolvePipeline} from '../../src/studio/preview-pipelines.js'
import {previewMaterials} from '../../src/studio/preview-materials.js'

// Exercise library constructors without loading any character or textile pack.
const hooks=registerHooks({load(url,ctx,next){
  if(url.endsWith('/epic/tables.js'))return {format:'module',shortCircuit:true,source:'export default {}'}
  return next(url,ctx)
}})
const {templates,createGarment}=await import('../../src/clothing/wardrobe.js')
const {createGarmentMaterial,garmentUniforms}=await import('../../src/clothing/shader.js')
hooks.deregister()

test('the Anime pass preserves every garment region and its physical shader',t=>{
  const pass=previewMaterials(),figure={group:new Group()},geometry=new BufferGeometry()
  const originals=new Map(),programs=new Map()
  t.after(()=>{
    pass.dispose()
    for(const materials of originals.values())for(const m of materials)m.dispose()
    geometry.dispose()
  })
  for(const type of Object.keys(templates)){
    const materials=Object.entries(createGarment(type,templateOptions(type)).regions).map(([region,r])=>
      createGarmentMaterial(r.material,{type,region,precompile:true}))
    const mesh=new Mesh(geometry,materials)
    mesh.name=type
    figure.group.add(mesh)
    originals.set(mesh,materials)
  }
  const pipeline=resolvePipeline({shade:'studio',renderStyle:'anime'})
  pass.prepare({pipeline,figure})
  for(const [mesh,materials] of originals){
    assert.equal(mesh.material.length,materials.length)
    materials.forEach((source,i)=>{
      const variant=mesh.material[i],name=mesh.name+'/'+source.name
      assert.ok(variant!==source,name)
      const uniforms=garmentUniforms(source)
      assert.ok(uniforms&&garmentUniforms(variant)===uniforms,name)
      assert.ok(variant.color.equals(source.color),name)
      assert.ok(variant.map===source.map,name)
      assert.equal(variant.transparent,source.transparent,name)
      assert.equal(variant.opacity,source.opacity,name)
      const shader={...ShaderLib[variant.isMeshPhysicalMaterial?'physical':'standard'],uniforms:{}}
      variant.onBeforeCompile(shader)
      assert.equal(shader.uniforms.animeSurfaceDetail.value,0,name)
      assert.ok(shader.surfaceInputs?.pigment,name)
      // A key shared by two different shader bodies makes the second item
      // inherit the first item's program, depending on the dressing order.
      const key=JSON.stringify([variant.type,variant.customProgramCacheKey(),variant.defines])
      const previous=programs.get(key)
      if(previous)assert.ok(previous.vertexShader===shader.vertexShader&&previous.fragmentShader===shader.fragmentShader,name)
      else programs.set(key,shader)
    })
  }
  pass.restore()
  pass.prepare({pipeline:resolvePipeline({shade:'studio',renderStyle:'realistic'}),figure})
  for(const [mesh,materials] of originals)assert.ok(mesh.material===materials,mesh.name)
  pass.restore()
})
