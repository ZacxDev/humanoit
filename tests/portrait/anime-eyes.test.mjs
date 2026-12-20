import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createAnimeEyes} from '../../src/portrait/anime-eyes.js'

const depth=(x,y)=>.4-x*x-y*y*.2
const vertices=mesh=>mesh.geometry.attributes.position
const height=mesh=>{
  const p=vertices(mesh)
  let lo=Infinity,hi=-Infinity
  // Measure the opening in its central vertical section. At partial
  // closure the eyelid arcs below the corners of the eye.
  for(let i=0;i<p.count;i++)if(Math.abs(mesh.geometry.attributes.uv.getX(i))<.001){
    lo=Math.min(lo,p.getY(i));hi=Math.max(hi,p.getY(i))
  }
  return hi-lo
}

test('independent lids close over the iris and remain on the curved face',()=>{
  const rig=createAnimeEyes(depth)
  const left=rig.group.getObjectByName('Left eye'),right=rig.group.getObjectByName('Right eye')
  const brow=rig.group.getObjectByName('Left brow')
  const initial=vertices(left).array.slice(),level=vertices(brow).getY(0),open=height(left)
  assert.ok(open>0)
  for(const blinkLeft of [.25,.5,.75,1]){
    rig.update({blinkLeft,browLeft:1})
    assert.ok(vertices(brow).getY(0)>level)
    assert.equal(height(right),open)
    assert.equal(left.visible,blinkLeft<1)
    if(left.visible)assert.ok(Math.abs(height(left)-open*(1-blinkLeft))<1e-6)
    for(const mesh of rig.group.children){
      const p=vertices(mesh)
      for(let i=0;i<p.count;i++){
        const clearance=p.getZ(i)-depth(p.getX(i),p.getY(i))
        assert.ok(clearance>.001&&clearance<.02)
      }
    }
  }
  rig.update({})
  assert.deepEqual(vertices(left).array,initial)
  rig.dispose()
  assert.equal(rig.group.children.length,0)
})

test('conjugate gaze moves in the same world direction without moving either lid',()=>{
  const rig=createAnimeEyes(depth)
  const lid=rig.group.getObjectByName('Left upper lid'),before=vertices(lid).version
  rig.update({lookX:.82,lookY:-.54})
  const gaze=label=>rig.group.getObjectByName(label+' eye').material.uniforms.gaze.value
  assert.ok(gaze('Left').x>0&&gaze('Left').y<0)
  assert.equal(gaze('Left').x,-gaze('Right').x)
  assert.equal(gaze('Left').y,gaze('Right').y)
  assert.equal(vertices(lid).version,before)
  rig.dispose()
})
