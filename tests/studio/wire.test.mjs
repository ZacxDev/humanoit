import test from 'node:test'
import assert from 'node:assert/strict'
import {BufferGeometry,BufferAttribute,Mesh} from 'three'
import {createWire} from '../../src/studio/wire.js'

test('wire uses welded edge endpoints through material seams, refinement and a switch back',()=>{
  const mesh=new Mesh(new BufferGeometry())
  const wire=createWire({indices:[0,1,2,2,1,3]},mesh)
  const settings={opacity:25,color:'#bc6039',xray:true}
  function read(map,layout){
    mesh.geometry.userData={toWelded:map,contactLayout:layout}
    const position=new BufferAttribute(new Float32Array((map?.length??4)*3),3)
    mesh.geometry.setAttribute('position',position)
    wire.update(true,settings)
    assert.equal(wire.lines.geometry.attributes.position,position)
    const {index,drawRange}=wire.lines.geometry
    return [...index.array.slice(0,drawRange.count)]
  }
  const plain=read()
  assert.deepEqual(plain,[0,1,1,2,1,3])
  const map=Uint32Array.of(3,0,2,2,1,1)
  assert.deepEqual(read(map).map(i=>map[i]),plain)
  assert.deepEqual(read(map,{index:[3,1,2]}),[1,2,2,3])
  assert.deepEqual(read(map).map(i=>map[i]),plain)
  assert.deepEqual(read(),plain)
  assert.equal(wire.lines.material.opacity,.25)
  assert.equal(wire.lines.material.color.getHexString(),'bc6039')
  assert.equal(wire.lines.material.depthTest,false)
  wire.update(false)
  assert.equal(mesh.material.polygonOffset,false)
  assert.equal(wire.lines.visible,false)
  wire.dispose()
  mesh.material.dispose()
  mesh.geometry.dispose()
})
