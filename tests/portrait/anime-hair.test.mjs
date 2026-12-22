import test from 'node:test'
import assert from 'node:assert/strict'
import {Color,Group,Matrix4,MeshBasicMaterial,Raycaster,Vector3} from 'three'
import {animeHair} from '../../src/portrait/anime-hair.js'
import {createAnimeSurface} from '../../src/portrait/anime-surface.js'

// The four landmarks used by follower() form a small synthetic head frame.
function fixture(){
  const anchor=new Float32Array(16000*3)
  for(const [i,x,y] of [[9958,.065,0],[15954,-.065,0],[2949,0,.06],[2970,0,-.06]])
    anchor.set([x,1.61+y,.01],3*i)
  const source={anchor}
  const model={restPositions:anchor,head:source}
  const portrait={group:new Group(),hair:new Group(),creatorHair:new Group()}
  const studio={root:new Group()}
  studio.root.visible=false
  portrait.group.add(portrait.hair,studio.root)
  portrait.hair.add(portrait.creatorHair)
  const mat=new MeshBasicMaterial(),rig=createAnimeSurface(mat)
  rig.group.scale.setScalar(.24)
  rig.group.position.set(0,1.42,.02)
  rig.group.updateMatrix()
  rig.restMatrix=rig.group.matrix.clone()
  const groom=animeHair(source,portrait,studio,rig)
  const update=(hair,color='#432344')=>{
    groom.update(model,{mode:'studio',skin:new Color('#f1c5a5'),hairColor:new Color(color),hair})
    portrait.group.updateMatrixWorld(true)
  }
  function bend(){
    // The illustrated neck adds a pose-dependent clearance translation.
    portrait.group.quaternion.setFromAxisAngle(new Vector3(0,0,1),Math.PI/3)
    portrait.group.position.set(.045,.025,0)
    portrait.group.updateMatrix()
    rig.group.position.set(.094,1.476,-.013)
    rig.group.rotation.set(.72,.04,Math.PI/3)
  }
  return {update,bend,rig,portrait,studio,groom,dispose(){groom.dispose();rig.dispose();mat.dispose()}}
}

function close(a,b){
  for(let k=0;k<16;k++)assert.ok(Math.abs(a.elements[k]-b.elements[k])<1e-9)
}

test('the procedural comb follows the illustrated skull through deep bends and yields to Creator for export',()=>{
  const {update,portrait,bend,groom,rig,dispose}=fixture()
  try{
    update('bun')
    const hair=portrait.hair.getObjectByName('Illustrated hair')
    const crown=hair.getObjectByName('Hairline and crown')
    const basis=rig.restMatrix.clone().invert().multiply(crown.matrixWorld)
    const dye=crown.geometry.attributes.color.array.slice()
    assert.ok(hair.visible&&!portrait.creatorHair.visible)
    assert.ok(hair.getObjectByName('Gathered chignon'))
    const p=new Vector3(),attr=crown.geometry.attributes.position
    let top=0
    for(let i=0;i<attr.count;i++){
      p.fromBufferAttribute(attr,i).applyMatrix4(basis)
      top=Math.max(top,p.y)
    }
    assert.ok(top>1&&top<1.1)
    bend()
    update('bun','#af5722')
    close(crown.matrixWorld,rig.group.matrix.clone().multiply(basis))
    assert.notDeepEqual(crown.geometry.attributes.color.array,dye)
    groom.present(false)
    assert.ok(!hair.visible&&portrait.creatorHair.visible)
    groom.present(true)
    assert.ok(hair.visible&&!portrait.creatorHair.visible)
    update('crop')
    assert.ok(hair.getObjectByName('Swept crop'))
    assert.equal(hair.getObjectByName('Gathered chignon'),undefined)
    update('none')
    assert.equal(hair.visible,false)
    rig.group.visible=false
    update('bun')
    assert.ok(!hair.visible&&portrait.creatorHair.visible)
  }finally{dispose()}
})

test('the illustrated crown clears the forehead, temples, back and top of the actual shell',()=>{
  const {rig,portrait,update,dispose}=fixture()
  try{
    rig.group.updateMatrixWorld(true)
    const skin=rig.group.getObjectByName('Anime face')
    for(const style of ['crop','bun']){
      update(style)
      const cap=portrait.hair.getObjectByName('Hairline and crown')
      const center=new Vector3(0,.526,-.014).applyMatrix4(rig.group.matrixWorld)
      // Sample both sides of the duplicated UV seam at the nape.
      for(const [x,y,z] of [[0,1,1],[-1,.35,0],[1,.35,0],[-.02,.2,-1],[.02,-.4,-1],[.01,1,.03]]){
        const n=new Vector3(x,y,z).normalize()
        const ray=new Raycaster(center.clone().add(n),n.negate())
        const a=ray.intersectObject(cap,false)[0],b=ray.intersectObject(skin,false)[0]
        assert.ok(a&&b&&a.distance<b.distance,style+' at '+[x,y,z])
      }
    }
  }finally{dispose()}
})

test('Studio applies the extra pose only to its display root, restoring export and ordinary preview',()=>{
  const {update,studio,portrait,bend,groom,rig,dispose}=fixture()
  try{
    studio.root.visible=true
    const identity=new Matrix4()
    update('studio')
    close(studio.root.matrix,identity)
    bend()
    update('studio')
    const adjusted=studio.root.matrix.clone()
    close(studio.root.matrixWorld,rig.group.matrix.clone().multiply(rig.restMatrix.clone().invert()))
    groom.present(false)
    close(studio.root.matrix,identity)
    groom.present(true)
    close(studio.root.matrix,adjusted)
    studio.root.visible=false
    update('none')
    close(studio.root.matrix,identity)
    assert.equal(studio.root.visible,false)
    assert.equal(portrait.hair.getObjectByName('Illustrated hair'),undefined)
    studio.root.visible=true
    update('studio')
    rig.group.visible=false
    update('studio')
    close(studio.root.matrix,identity)
  }finally{dispose()}
})
