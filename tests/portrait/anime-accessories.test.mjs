import assert from 'node:assert/strict'
import test from 'node:test'
import {Group,Matrix4,Mesh,Vector3} from 'three'
import {eyeAccessories} from '../../src/portrait/anime-accessories.js'
import {garmentMeshes} from '../../src/studio/garment-meshes.js'

test('eye attachments follow the alternate bridge during a head turn and restore exactly',()=>{
  const rig={group:new Group(),eyeSeat:new Vector3(0,.42,.4)}
  rig.group.position.set(.21,1.41,.02)
  rig.group.scale.setScalar(.25)
  rig.group.updateMatrixWorld()
  rig.restMatrix=rig.group.matrixWorld.clone()
  const rest=new Float32Array(16000*3)
  const bridge=new Vector3(.01,.49,.452)
  const anchors=[[2935,bridge],[8143,new Vector3(.38,.56,-.07)],[14121,new Vector3(-.38,.56,-.07)],
    [9921,new Vector3(.335,.48,.185)],[15919,new Vector3(-.335,.48,.185)]]
  for(const [i,p] of anchors)p.clone().applyMatrix4(rig.restMatrix).toArray(rest,3*i)
  const prepare=eyeAccessories(rig),mesh=new Mesh()
  assert.equal(prepare([],rest),undefined)
  for(const yaw of [0,-.68,1.22]){
    rig.group.rotation.y=yaw
    rig.group.updateMatrixWorld()
    mesh.matrixWorld.copy(rig.group.matrixWorld)
    const original=mesh.matrixWorld,world=original.clone()
    const restore=prepare([mesh],rest)
    const fit=bridge.clone().applyMatrix4(mesh.matrixWorld)
    assert.ok(fit.distanceTo(rig.eyeSeat.clone().applyMatrix4(rig.group.matrixWorld))<1e-6)
    restore()
    assert.equal(mesh.matrixWorld,original)
    assert.ok(mesh.matrixWorld.equals(world))
    assert.ok(mesh.matrix.equals(new Matrix4()))
  }
})

test('live and decoded layers use the same wardrobe slots for attachments and footwear',()=>{
  const group=new Group(),layer=new Group(),a=new Mesh(),b=new Mesh(),c=new Mesh()
  const preview={group:new Group(),items:[{id:1,type:'boots'},{id:2,type:'glasses'}]}
  layer.userData.ultrahumanGarment={type:'glasses'}
  layer.add(a)
  b.userData.previewGarmentId=1
  c.userData.previewGarmentId=2
  preview.group.add(b,c)
  group.add(layer,preview.group)
  assert.deepEqual(garmentMeshes(group,preview,'eyes'),[a,c])
  assert.deepEqual(garmentMeshes(group,preview,'feet'),[b])
  c.visible=layer.visible=false
  assert.deepEqual(garmentMeshes(group,preview,'eyes'),[])
})
