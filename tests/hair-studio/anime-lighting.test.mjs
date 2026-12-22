import test from 'node:test'
import assert from 'node:assert/strict'
import {Group,BackSide} from 'three'
import {animeMaterials} from '../../src/studio/anime-materials.js'
import {settings,N,stride} from '../../src/hair-studio/curves.js'
import {strands} from '../../src/hair-studio/render.js'
import {illustratedLocks} from '../../src/hair-studio/anime-locks.js'
import {buildLocks} from '../../src/hair-studio/locks/build.js'
import {hybridHair} from '../../src/hair-studio/locks/render.js'

const pipeline={id:'anime',look:{animeShading:{azimuth:90,highlight:0,bands:88,detailInk:15}}}

function fixture(t,{shared=false,trimmed=false,wisps=false}={}){
  const count=96,out=new Float32Array(count*stride)
  const ids=Uint16Array.from({length:count},(_,i)=>wisps&&i>90?2:i%2)
  const times=trimmed?new Float32Array(count*N):undefined
  for(let i=0;i<count;i++)for(let j=0;j<N;j++){
    const t=j/(N-1)
    out.set([(ids[i]?1:-1)*(.038+.045*Math.sin(t*2.1)),1.71-.22*t,.06-.0004*i],i*stride+j*3)
    if(times)times[i*N+j]=j*.5
  }
  const fibers={out,ids,times,keys:Uint32Array.from(ids,(_,i)=>i),shade:new Float32Array(count).fill(1),
    widths:shared?new Uint8Array(count*N).fill(189):undefined,
    cut:'custom',holds:Float32Array.of(.25,.25,.25),zones:Uint8Array.of(2,2,2),wispStart:2}
  const look={hairColor:'#645274',shade:'studio',groom:{...settings('custom'),density:count,
    rootColor:'#242417',rootLength:20,strandDetail:true}}
  const base={cut:'custom',wispStart:2,anchors:shared}
  const styled={...fibers,out:out.slice(0,3*stride)}
  const view=strands(base,styled,look.groom,null,fibers)
  const original=out.slice(),draw=illustratedLocks(base,styled,view)
  assert.deepEqual(out,original)
  const root=new Group()
  root.add(view.mesh,view.guides)
  view.guides.visible=false
  const studio={root,view,mode:'Strands',
    prepareAnime(light){return draw.prepare(studio,{...look,...light})}}
  const figure={group:root,studio},stage=animeMaterials()
  const prepare=()=>stage.prepare({pipeline,figure})
  t.after(()=>{stage.dispose();draw.dispose();studio.hybrid?.dispose();view.dispose()})
  return {look,draw,view,figure,studio,stage,prepare}
}

test('anime replaces fast, instanced and detailed paths with the same opaque, tapered volumes',t=>{
  for(const shared of [false,true]){
    const {look,draw,view,stage,prepare}=fixture(t,{shared,wisps:true})
    const {mesh,locks}=draw,{position,color,stroke}=mesh.geometry.attributes
    for(const fine of [false,true,false]){
      look.groom.strandDetail=fine
      view.update(look)
      const {material,geometry}=view.mesh
      assert.equal(material.defines.SHARED_RIBBON,shared&&!fine)
      const u=material.uniforms,maps=[u.motion.value,u.extinction.value,u.orderedSpans.value]
      const versions=maps.map(map=>map?.version)
      prepare()
      assert.equal(view.mesh.visible,false)
      assert.equal(mesh.material.transparent,false)
      assert.equal(mesh.material.depthWrite,true)
      assert.equal(mesh.children[0].material.side,BackSide)
      assert.equal(mesh.children[0].geometry,mesh.geometry)
      assert.equal(mesh.material.uniforms.animeAzimuth.value,Math.PI/2)
      assert.equal(mesh.material.uniforms.animeHighlight.value,0)
      assert.ok(locks.length>1&&locks.length<view.fibers.ids.length/3)
      for(const lock of locks){
        assert.ok(lock.guides.every(id=>id<2))
        assert.ok(lock.widths.at(-2)<lock.widths[N]*.03)
      }
      for(const a of [position,color,stroke])assert.ok(a.array.every(Number.isFinite))
      assert.ok(mesh.geometry.index.array.every(i=>i<position.count))
      stage.restore()
      assert.equal(view.mesh.visible,true)
      assert.equal(mesh.parent,null)
      assert.equal(view.mesh.geometry,geometry)
      assert.equal(view.mesh.material,material)
      assert.deepEqual(maps.map(map=>map?.version),versions)
    }
  }
})

test('lighting drafts reuse buffers, dye edits recolor, diagnostics and hidden hair stay untouched',t=>{
  const {look,draw,view,figure,studio,stage,prepare}=fixture(t)
  prepare()
  const {mesh}=draw,{position,color}=mesh.geometry.attributes
  const version=position.version,initial=color.array.slice()
  stage.prepare({pipeline:{id:'anime',look:{animeShading:{ink:0}}},figure})
  assert.equal(mesh.material.uniforms.animeHighlight.value,.5)
  assert.equal(mesh.children[0].visible,false)
  assert.equal(position.version,version)
  look.hairColor='#c44261'
  prepare()
  assert.notDeepEqual(color.array,initial)
  stage.restore()
  for(const mode of ['Guides','Shape','Locks','Hidden']){
    studio.mode=mode
    studio.root.visible=mode!=='Hidden'
    studio.source={visible:mode==='Shape'}
    view.guides.visible=mode==='Guides'
    prepare()
    assert.equal(mesh.parent,null)
    assert.equal(view.mesh.visible,true)
    stage.restore()
  }
})

test('trimmed guide motion and both contact layouts deform the illustrated locks',t=>{
  const {draw,view,prepare}=fixture(t,{trimmed:true})
  const {position,guide}=draw.mesh.geometry.attributes
  prepare()
  const start=guide.getX(0),tip=position.getX(position.count-1)
  const data=view.motion.image.data
  for(let j=0;j<data.length/4;j++)data[4*j]=.001*(j%N)
  view.motion.needsUpdate=true
  prepare()
  assert.ok(Math.abs(guide.getX(0)-start)<.0002)
  assert.ok(Math.abs(position.getX(position.count-1)-tip-.0115)<.0002)
  view.resetMotion()
  const size=view.fibers.ids.length*N,offsets=new Uint8Array(Math.ceil(size/1024)*4096).fill(128)
  for(let i=0;i<size;i++)offsets[4*i]=135
  view.useContact(offsets)
  prepare()
  assert.ok(Math.abs(guide.getX(0)-start-.007)<.00001)
  const compact=new Uint8Array(4096).fill(128)
  compact[0]=123
  view.useContact(compact,new Uint32Array(size).fill(1))
  prepare()
  assert.ok(Math.abs(guide.getX(0)-start+.005)<.00001)
})

test('hybrid motion and comparison draws share the draft and restore every source layer',t=>{
  const {view,draw,stage,figure,studio,look}=fixture(t)
  const fibers=view.fibers
  const bake=studio.locks=buildLocks(fibers)
  const hybrid=studio.hybrid=hybridHair(bake,fibers,null,null,2)
  hybrid.update(look)
  studio.mode='Hybrid'
  studio.root.add(hybrid.mesh)
  view.mesh.visible=false
  const prepare=()=>stage.prepare({pipeline,figure:{group:new Group()},reference:figure})
  prepare()
  const {mesh}=draw,{position}=mesh.geometry.attributes
  assert.equal(mesh.parent,studio.root)
  assert.equal(hybrid.mesh.visible,false)
  assert.equal(view.mesh.visible,false)
  assert.equal(mesh.material.uniforms.animeBands.value,.88)
  // A moving root keeps its width fitted to the scalp. The free tip
  // and the underlying guide travel the entire translation.
  const tip=position.count-1,start=position.getX(tip)
  const delta=new Float32Array(bake.rig.parent.length*N*4)
  for(let i=0;i<delta.length;i+=4)delta[i]=.017
  hybrid.applyMotion(delta)
  prepare()
  assert.ok(Math.abs(position.getX(tip)-start-.017)<.00001)
  hybrid.applyMotion(null)
  prepare()
  assert.ok(Math.abs(position.getX(tip)-start)<.00001)
  stage.restore()
  assert.equal(hybrid.mesh.visible,true)
  assert.equal(view.mesh.visible,false)
  assert.equal(mesh.parent,null)
})
