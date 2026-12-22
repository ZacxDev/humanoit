import {test} from 'node:test'
import assert from 'node:assert/strict'
import {BufferGeometry,Float32BufferAttribute,ShaderLib,Vector4} from 'three'
import {updateDorsal} from '../../src/extremities/dorsal-contours.js'
import {createSurface} from '../../src/studio/fabric.js'
import {expandAttribute} from '../../src/studio/bake.js'
import {contactSurface} from '../../src/studio/contact-surface.js'

test('foot style reaches the live shader, UV duplicates and contact subdivision',async t=>{
  // A synthetic triangle with one seam and a subdivided edge.
  const body={engine:'momentum',anchor:Float32Array.of(0,0,0,1,0,0,0,1,0),
    regions:{arms:new Float32Array(3),shirt:new Float32Array(3)}}
  t.mock.method(globalThis,'fetch',async url=>{
    return new Response(new Uint8Array(url.endsWith('micro-normal.bin')?1024*1024*4:6))
  })
  const surface=await createSurface(body)
  const patch=contactSurface(),mesh=new BufferGeometry()
  t.after(()=>{patch.dispose();mesh.dispose();surface.material.dispose()})
  const style=surface.attributes.footStyle
  assert.equal(style.itemSize,4)
  assert.equal(style.count,3)
  assert.ok(style.array.every(v=>v===0))
  const shader={uniforms:{},vertexShader:ShaderLib.standard.vertexShader,fragmentShader:ShaderLib.standard.fragmentShader}
  surface.material.onBeforeCompile(shader)
  assert.match(shader.vertexShader,/vFootStyle\s*=\s*footStyle\s*;/)
  assert.match(shader.fragmentShader,/varying vec4 [^;]*\bvFootStyle\b/)
  const {shade}=surface.attributes
  assert.equal(shade.itemSize,4)
  shade.setXYZW(1,.5,.75,.25,.125)
  assert.deepEqual([...expandAttribute(shade,[1,0,2,1]).array.slice(-4)],[.5,.75,.25,.125])
  assert.match(shader.vertexShader,/attribute vec4 shade;/)
  assert.match(shader.fragmentShader,/varying vec4 vShade;/)
  assert.match(shader.fragmentShader,/float fold=clamp\(vShade.w/)
  assert.match(shader.fragmentShader,/dorsalHeight\(q,pixel,detail\)/)
  assert.match(shader.fragmentShader,/s\.relief\.slope\+=footSlope\(form\.yz,sign\(p\.x\)\)/)
  assert.match(shader.fragmentShader,/relief\*footSlope\(gradient,sign\(p\.x\)\)/)
  assert.doesNotMatch(shader.fragmentShader,/s\.height\+=rise|s\.height\+=13\.4\*ridge/)
  for(const side of ['Left','Right']){
    assert.ok(shader.uniforms['dorsal'+side].value.isVector4)
    assert.ok(shader.uniforms['crest'+side].value.isVector4)
    assert.equal(shader.uniforms['crest'+side].value.w,0)
  }
  // The UV baker uses the same vertex attributes and assignment block.
  assert.ok(shader.vertexShader.includes(surface.attrs))
  assert.ok(shader.vertexShader.includes(surface.assign))
  assert.ok(Object.keys(surface.attributes).length+3<=16,'reserve position, normal and UV')
  style.setXYZW(0,.5,1,.5,1)
  style.setXYZW(1,1,1,1,0)
  const uv=expandAttribute(style,[1,0,2,1])
  assert.deepEqual(uv.array.slice(0,4),uv.array.slice(-4))
  assert.deepEqual(uv.array.slice(4,8),style.array.slice(0,4))
  mesh.setAttribute('position',new Float32BufferAttribute(body.anchor,3))
  mesh.setAttribute('footStyle',style)
  mesh.computeBoundingBox()
  mesh.computeBoundingSphere()
  const split={base:3,parents:[0,1],index:[0,3,2,3,1,2],positions:new Float32Array(12)}
  const refined=()=>patch.update(mesh,split).attributes.footStyle.array.slice(12,16)
  assert.deepEqual([...refined()],[.75,1,.75,.5])
  style.setXYZW(0,0,0,1,1)
  style.needsUpdate=true
  assert.deepEqual([...refined()],[.5,.5,1,.5])
})

test('fine dorsal relief fades under thicker tissue and defaults to neutral',()=>{
  const shape=new Vector4(),finish=new Vector4()
  const sample=d=>{
    updateDorsal(shape,finish,d)
    return [...shape.toArray(),...finish.toArray()]
  }
  const zero=new Array(8).fill(0)
  assert.deepEqual(sample(),zero)
  const detail={ankleRidge:88,outerSweep:100,toeExtensors:84,tendon:100}
  assert.deepEqual(sample(detail),zero)
  const lean=sample({...detail,fineRelief:90})
  const padded=sample({...detail,fineRelief:90,cushion:75})
  for(let i=0;i<4;i++)assert.ok(lean[i]>padded[i]&&padded[i]>0)
  assert.deepEqual(sample({...detail,branchRelief:225,crestLight:250,trunkSlant:-56}),[0,0,0,0,1,-9,1,0])
  assert.deepEqual(sample({fineRelief:NaN,crestLight:Infinity,trunkSlant:Infinity}),zero)
})

test('ankle channel feeds the side-specific skin shader independently of vein style',()=>{
  const shape=new Vector4(),finish=new Vector4()
  function sample(d){
    updateDorsal(shape,finish,d)
    return finish.w
  }
  assert.equal(sample(),0)
  assert.equal(sample({lateralChannel:Infinity}),0)
  assert.equal(sample({lateralChannel:150}),sample({lateralChannel:100}))
  const gain=sample({lateralChannel:88})
  assert.ok(gain>0)
  assert.equal(sample({lateralChannel:88,veins:100,branchRelief:80,trunkSlant:1}),gain)
  assert.ok(sample({lateralChannel:88,cushion:100})<gain)
  assert.equal(sample({lateralChannel:0}),0)
})
