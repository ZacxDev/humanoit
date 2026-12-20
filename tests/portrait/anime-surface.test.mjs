import {test} from 'node:test'
import assert from 'node:assert/strict'
import {MeshBasicMaterial,Raycaster,Vector3} from 'three'
import {createAnimeSurface} from '../../src/portrait/anime-surface.js'

test('skull and ear shells are closed with consistent outward winding',()=>{
  const material=new MeshBasicMaterial()
  const face=createAnimeSurface(material)
  const [head,left,right]=face.group.children
  assert.equal(left.geometry,right.geometry)
  assert.equal(left.scale.x,-right.scale.x)
  const ear=left.geometry.attributes.ear,coordinate=new Vector3()
  assert.equal(ear.count,left.geometry.attributes.position.count)
  for(let i=0;i<ear.count;i++){
    assert.ok(Math.abs(coordinate.fromBufferAttribute(ear,i).lengthSq()-1)<1e-6)
  }
  for(const {geometry} of [head,left]){
    const p=geometry.attributes.position,t=geometry.index.array
    const edges=new Set()
    let volume=0
    const a=new Vector3(),b=new Vector3(),c=new Vector3()
    for(let i=0;i<t.length;i+=3){
      a.fromBufferAttribute(p,t[i]);b.fromBufferAttribute(p,t[i+1]);c.fromBufferAttribute(p,t[i+2])
      volume+=a.dot(b.cross(c))/6
      for(let j=0;j<3;j++){
        const u=t[i+j],v=t[i+(j+1)%3]
        if(!edges.delete(v*p.count+u))edges.add(u*p.count+v)
      }
    }
    assert.ok(volume>0)
    assert.equal(edges.size,0)
  }
  face.dispose()
  material.dispose()
})

test('moving surface follows mouth and eye anchors and resetting the jaw restores the mesh',()=>{
  const material=new MeshBasicMaterial()
  const face=createAnimeSurface(material),head=face.group.children[0]
  const positions=head.geometry.attributes.position,original=positions.array.slice()
  const ray=new Raycaster(new Vector3(),new Vector3(0,0,-1))
  for(const channels of [{},{jawOpen:1},{jawOpen:.6,smile:1},{jawOpen:.4,pucker:1}]){
    face.update(channels)
    assert.ok(Math.abs(positions.getY(0)+.09*(channels.jawOpen??0))<1e-6)
    assert.equal(positions.getY(positions.count-1),1)
    for(const [x,y] of [[.18,.41],[-.16,.54],[0,.26],[.048,.153],[.02,.115]]){
      ray.ray.origin.set(x,y,1)
      const hit=ray.intersectObject(head)[0]
      assert.ok(Math.abs(hit.point.z-face.depth(x,y))<.0015)
    }
  }
  face.update()
  assert.deepEqual(positions.array,original)
  face.dispose()
  material.dispose()
})

test('speech and expression extremes preserve the orientation of every skull triangle',()=>{
  const material=new MeshBasicMaterial(),face=createAnimeSurface(material)
  const [head]=face.group.children
  const a=new Vector3(),b=new Vector3(),c=new Vector3()
  const {position}=head.geometry.attributes,index=head.geometry.index.array
  const rest=position.clone()
  function direction(p,i){
    a.fromBufferAttribute(p,index[i])
    b.fromBufferAttribute(p,index[i+1]).sub(a)
    c.fromBufferAttribute(p,index[i+2]).sub(a)
    return b.cross(c)
  }
  const normal=new Vector3()
  for(const jawOpen of [0,.5,1]){
    face.update({jawOpen,pucker:1,smile:1})
    for(let i=0;i<index.length;i+=3){
      normal.copy(direction(rest,i))
      assert.ok(normal.dot(direction(position,i))>0)
    }
  }
  face.dispose()
  material.dispose()
})
