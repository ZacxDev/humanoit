import test from 'node:test'
import assert from 'node:assert/strict'
import {Group,Mesh,MeshStandardMaterial,MeshPhysicalMaterial,MeshBasicMaterial,ShaderLib,Texture} from 'three'
import {previewMaterials} from '../../src/studio/preview-materials.js'
import {resolvePipeline} from '../../src/studio/preview-pipelines.js'
import {materialSource} from '../../src/studio/material-variants.js'

const look={shade:'studio',renderStyle:'anime'}
const anime=resolvePipeline(look)
function draw(){
  const figure={group:new Group()},reference={group:new Group()},seat=new Group()
  return {pipeline:anime,figure,reference,seat}
}

test('stage borrows material arrays and late attachments only for the active draw',t=>{
  const pass=previewMaterials(),scene=draw()
  t.after(pass.dispose)
  const map=new Texture(),alphaMap=new Texture()
  const source=new MeshPhysicalMaterial({color:0x294325,map,alphaMap,opacity:.5,transparent:true,transmission:.25})
  const label=new MeshBasicMaterial(),skin=new MeshStandardMaterial(),hidden=new Mesh(undefined,source)
  hidden.visible=false
  skin.defines.STUDIO_PREVIEW=1
  source.defines.TEST_INPUT=1
  source.defaultAttributeValues={clothUV:[0,0]}
  const authored={value:'unchanged'}
  source.onBeforeCompile=s=>{s.uniforms.sample=authored}
  source.customProgramCacheKey=()=>'shared'
  const original=[source,label,skin],mesh=new Mesh(undefined,original)
  const mirror=new Mesh(undefined,source),seat=new Mesh(undefined,source)
  scene.figure.group.add(mesh,hidden)
  scene.reference.group.add(mirror)
  scene.seat.add(seat)
  pass.prepare(scene)
  const m=mesh.material[0]
  assert.notEqual(m,source)
  assert.equal(materialSource(m),source)
  assert.equal(materialSource(source),source)
  assert.equal(mesh.material[1],label)
  assert.equal(mesh.material[2],skin)
  assert.equal(hidden.material,source)
  assert.equal(mirror.material,m)
  assert.equal(seat.material,m)
  assert.equal(m.map,map)
  assert.equal(m.alphaMap,alphaMap)
  assert.equal(m.transmission,.25)
  assert.equal(m.defines.TEST_INPUT,1)
  assert.equal(m.defaultAttributeValues,source.defaultAttributeValues)
  const shader={...ShaderLib.physical,uniforms:{}}
  m.onBeforeCompile(shader)
  assert.equal(shader.uniforms.sample,authored)
  assert.match(shader.fragmentShader,/animeMaterial\(/)
  assert.equal(shader.uniforms.animeHighlight.value,.5)
  pass.restore()
  assert.equal(mesh.material,original)
  assert.equal(mirror.material,source)
  assert.equal(seat.material,source)
  assert.equal(source.customProgramCacheKey(),'shared')

  const late=new Mesh(undefined,source)
  scene.figure.group.add(late)
  const version=m.version
  source.needsUpdate=true
  source.opacity=.36
  scene.pipeline=resolvePipeline(look,{id:'anime',settings:{highlight:88}})
  pass.prepare(scene)
  assert.equal(late.material,m)
  assert.ok(m.version>version)
  assert.equal(m.opacity,.36)
  assert.equal(shader.uniforms.animeHighlight.value,.88)
  pass.restore()
  let releases=0
  m.addEventListener('dispose',()=>releases++)
  map.addEventListener('dispose',()=>assert.fail('released a borrowed texture'))
  source.addEventListener('dispose',()=>assert.fail('released an original material'))
  scene.figure.group.clear()
  scene.reference.group.clear()
  scene.seat.clear()
  pass.prepare(scene)
  assert.equal(releases,1)
})

test('a failed comparison pass unwinds prepared hair, lights and surfaces before the next draw',t=>{
  const pass=previewMaterials(),scene=draw()
  t.after(pass.dispose)
  const source=new MeshStandardMaterial(),body=new Mesh(undefined,source)
  scene.figure.group.add(body)
  let hair=false
  scene.figure.studio={prepareAnime(){hair=true;return ()=>{hair=false}}}
  scene.reference.studio={prepareAnime(){throw Error('interrupted')}}
  assert.throws(()=>pass.prepare(scene),/interrupted/)
  assert.equal(hair,false)
  assert.equal(body.material,source)
  delete scene.reference.studio
  pass.prepare(scene)
  assert.equal(hair,true)
  assert.notEqual(body.material,source)
  pass.restore()
  pass.restore()
  assert.equal(hair,false)
  let shadow=false
  scene.figure.strandShadows={prepare(){shadow=true},restore(){shadow=false}}
  for(const shade of ['studio','wire','rig','clay']){
    scene.pipeline=resolvePipeline({shade,renderStyle:'realistic'})
    pass.prepare(scene)
    assert.equal(body.material,source)
    assert.equal(shadow,true)
    assert.equal(hair,false)
    pass.restore()
    assert.equal(shadow,false)
  }
})
