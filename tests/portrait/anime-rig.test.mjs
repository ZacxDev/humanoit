import test from 'node:test'
import assert from 'node:assert/strict'
import {Group,Matrix4,OrthographicCamera,PerspectiveCamera,Raycaster,Vector3} from 'three'
import {animeChannels,createAnimeRig} from '../../src/portrait/anime.js'

test('the illustrated rig reads asymmetric Creator channels and centres unprovided controls',()=>{
  const controls={
    eyeBlinkR:.9,eyeSquintInnerR:.5,eyeLookLeftR:.5,eyeLookLeftL:1,eyeLookDownR:.5,
    browRaiseInL:.2,browRaiseOuterL:.4,mouthCornerPullR:.8,mouthFunnelUL:.6,jawOpen:.5
  }
  assert.deepEqual(animeChannels(Object.keys(controls),Object.values(controls)),{
    blinkLeft:0,blinkRight:1,browLeft:.4,browRight:0,lookX:.75,lookY:-.25,
    smile:.4,pucker:.3,jawOpen:.5
  })
})

test('speech and smiling animate the mouth without rebuilding it, then reset exactly',()=>{
  const rig=createAnimeRig(),mouth=rig.group.getObjectByName('Anime articulation').children[0]
  const {position}=mouth.geometry.attributes,initial=position.array.slice()
  assert.equal(mouth.material.uniforms.neutral.value,1)
  rig.update({smile:1})
  assert.equal(mouth.material.uniforms.neutral.value,0)
  assert.notDeepEqual(position.array,initial)
  const smile=position.array.slice()
  rig.update({smile:1,jawOpen:1,pucker:.6})
  assert.notDeepEqual(position.array,smile)
  assert.equal(mouth.geometry.attributes.position,position)
  assert.ok(position.array.every(Number.isFinite))
  rig.update({})
  assert.deepEqual(position.array,initial)
  assert.equal(mouth.material.uniforms.neutral.value,1)
  rig.dispose()
})

test('the chin shadow stays on the same throat point in each camera and follows the actual jaw',()=>{
  const rig=createAnimeRig(),actor=new Group()
  const uniforms={animeHead:{},animeViewToHead:{value:new Matrix4()},animeJawOpen:{}}
  actor.add(rig.group)
  actor.position.set(-.6,.12,.35)
  actor.rotation.y=-.55
  rig.group.scale.setScalar(.258)
  rig.group.position.set(.012,1.421,-.04)
  rig.group.rotation.set(.38,.2,-.11)
  actor.updateMatrixWorld(true)
  const sample=new Vector3(.024,-.19,.12)
  for(const camera of [new OrthographicCamera(),new PerspectiveCamera()]){
    camera.position.set(camera.isOrthographicCamera?2:-3,1.7,1.2)
    camera.lookAt(0,1.44,0)
    camera.updateMatrixWorld()
    for(const jawOpen of [0,.42,1.1,0]){
      rig.update({jawOpen})
      rig.projectChin(uniforms,camera)
      const view=sample.clone().applyMatrix4(rig.group.matrixWorld).applyMatrix4(camera.matrixWorldInverse)
      assert.ok(view.applyMatrix4(uniforms.animeViewToHead.value).distanceTo(sample)<1e-10)
      assert.equal(uniforms.animeJawOpen.value,Math.min(jawOpen,1))
      assert.equal(uniforms.animeHead.value,true)
    }
  }
  rig.group.visible=false
  rig.projectChin(uniforms,new PerspectiveCamera())
  assert.equal(uniforms.animeHead.value,false)
  rig.dispose()
})

// Intersect every projected triangle edge with a handful of horizontal
// and vertical scan lines. This does not use the renderer’s winding test.
function checkSpans(shell,camera){
  const {headSpans,headRect,headOutlineValid}=shell.material.uniforms
  assert.equal(headOutlineValid.value,true)
  const {width,data}=headSpans.value.image
  const {position}=shell.geometry.attributes,index=shell.geometry.index.array
  const rect=headRect.value,x=new Float32Array(position.count),y=new Float32Array(position.count)
  const p=new Vector3()
  for(let i=0;i<position.count;i++){
    p.fromBufferAttribute(position,i).applyMatrix4(shell.matrixWorld).project(camera)
    x[i]=(Math.fround(p.x)-rect.x)*rect.z
    y[i]=(Math.fround(p.y)-rect.y)*rect.w
  }
  for(const [u,v,offset] of [[x,y,0],[y,x,2]]){
    for(const f of [.017,.18,.35,.49,.62,.89,.977]){
      const row=Math.round(f*(width-1))
      let lo=Infinity,hi=-Infinity
      for(let k=0;k<index.length;k++){
        const a=index[k],b=index[k%3===2?k-2:k+1]
        if((v[a]<row)===(v[b]<row))continue
        const at=u[a]+(row-v[a])*(u[b]-u[a])/(v[b]-v[a])
        lo=Math.min(lo,at);hi=Math.max(hi,at)
      }
      const k=4*row+offset
      assert.ok(Math.abs(data[k]-lo)<.002&&Math.abs(data[k+1]-hi)<.002,shell.name+' row '+row)
    }
  }
}

test('skull and mirrored ears follow the exterior at steep pitch, roll and perspective',t=>{
  const rig=createAnimeRig()
  t.after(()=>rig.dispose())
  const shells=rig.group.getObjectByName('Anime head').children
  rig.group.rotation.set(.06,.23,.12)
  rig.group.scale.setScalar(.25)
  rig.group.updateMatrixWorld()
  const camera=new PerspectiveCamera(22,1,.01,2)
  const ortho=new OrthographicCamera(-.18,.18,.18,-.18,.01,2)
  const spans=new Set()
  for(const [cam,x,y,z] of [[ortho,-.43,-.47,.84],[ortho,.06,.95,.44],[camera,.69,.78,.32],[camera,0,.11,-.9]]){
    cam.position.set(x,y,z)
    cam.lookAt(0,.125,0)
    cam.updateMatrixWorld()
    for(const shell of shells){
      shell.material.uniformsNeedUpdate=false
      shell.onBeforeRender(null,null,cam)
      assert.ok(shell.material.uniformsNeedUpdate)
      const texture=shell.material.uniforms.headSpans.value
      spans.add(texture)
      checkSpans(shell,cam)
      const version=texture.version
      shell.onBeforeRender(null,null,cam)
      assert.equal(texture.version,version)
    }
  }
  assert.equal(spans.size,3)
  const skull=shells[0]
  skull.onBeforeRender(null,null,camera)
  const texture=skull.material.uniforms.headSpans.value,version=texture.version
  rig.update({pucker:.6,jawOpen:.95})
  skull.onBeforeRender(null,null,camera)
  assert.equal(texture.version,version+1)
  checkSpans(skull,camera)
  camera.position.y+=.18
  camera.updateMatrixWorld()
  skull.onBeforeRender(null,null,camera)
  assert.equal(texture.version,version+2)
  checkSpans(skull,camera)
  camera.position.set(0,.1,0)
  camera.updateMatrixWorld()
  skull.onBeforeRender(null,null,camera)
  assert.equal(skull.material.uniforms.headOutlineValid.value,false)
})

test('the lip line clears the triangulated upper lip at full articulation',()=>{
  const rig=createAnimeRig(),head=rig.group.getObjectByName('Anime face')
  const {position,color}=rig.group.getObjectByName('Anime articulation').children[0].geometry.attributes
  const ray=new Raycaster(new Vector3(),new Vector3(0,0,-1))
  rig.update({jawOpen:1,smile:.25})
  // Sample each side of the lip crease where interpolated depth differs
  // the most from the analytic surface used to position the ink.
  for(const x of [-.054,.054]){
    let nearest=-1,distance=Infinity
    for(let i=0;i<position.count;i++){
      if(color.getW(i)<.5)continue
      const d=Math.hypot(position.getX(i)-x,position.getY(i)-.154)
      if(d<distance){nearest=i;distance=d}
    }
    assert.ok(distance<.005)
    ray.ray.origin.set(position.getX(nearest),position.getY(nearest),1)
    const gap=position.getZ(nearest)-ray.intersectObject(head)[0].point.z
    assert.ok(gap>.0008&&gap<.005)
  }
  rig.dispose()
})
