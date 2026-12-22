import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import {N,stride,settings} from '../../src/hair-studio/curves.js'
import {strands} from '../../src/hair-studio/render.js'
import {hairThumbnail} from '../../src/hair-studio/mannequin.js'
import {shellTint} from '../../src/hair-studio/shell-tint.js'

function fixture(){
  const groom={...settings('custom'),density:4,edits:[{op:'Tint',hits:[[1,1]]}]}
  const out=new Float32Array(4*stride)
  const times=new Float32Array(4*N)
  for(let i=0;i<4;i++)for(let j=0;j<N;j++){
    out.set([.16,1.71-j*.004,i<2?.08:-.08],i*stride+j*3)
    times[i*N+j]=j*.9
  }
  const fibers={out,times,ids:Uint16Array.of(1,0,1,2),inner:Uint8Array.of(1,0,0,1),shade:Float32Array.of(.9,.8,.7,.6)}
  const view=strands({wispStart:2},{out},groom,null,fibers,{data:new Uint8Array(1)})
  return {view,look:{groom,hairColor:'#ce9c67'}}
}

test('Hybrid releases the draw arrays once while paint, contacts and tint remain live',()=>{
  const {view,look}=fixture()
  const {mesh,fibers,motion,guides}=view,{geometry,material}=mesh
  const vertices=geometry.attributes.position.data.array.slice(),order=geometry.index.array.slice()
  const {offsets,bodyField}=material.uniforms
  const correction=new Uint8Array(4096),surface=new Uint8Array(16)
  let disposals=0
  geometry.addEventListener('dispose',()=>{
    assert.ok(geometry.index&&geometry.attributes.position)
    disposals++
  })
  try{
    assert.equal(view.suspend(),true)
    assert.equal(view.suspended,true)
    assert.equal(disposals,1)
    assert.equal(geometry.index,null)
    assert.deepEqual(geometry.attributes,{})
    view.paint(fibers.out.map(x=>x+.1))
    assert.ok(guides.geometry.attributes.position.getX(0)>.25)
    view.useContact(correction)
    view.useSurface({data:surface})
    look.groom.edits.push({op:'Untint',hits:[[1,.5]]},{op:'Tint',hits:[[0,.25]]})
    for(let i=0;i<10;i++){
      view.update(look,true)
      assert.equal(view.suspend(),false)
      assert.equal(mesh.geometry,geometry)
    }
    assert.equal(disposals,1)
    assert.equal(view.resume(),true)
    const rebuilt=mesh.geometry
    assert.equal(view.resume(),false)
    assert.equal(mesh.geometry,rebuilt)
    assert.equal(view.mesh,mesh)
    assert.equal(mesh.material,material)
    assert.equal(view.motion,motion)
    assert.equal(view.fibers,fibers)
    assert.equal(offsets.value.image.data,correction)
    assert.equal(bodyField.value.image.data,surface)
    assert.deepEqual(rebuilt.attributes.position.data.array,vertices)
    assert.deepEqual(rebuilt.index.array,order)
    const mask=rebuilt.attributes.accentWeight.array
    assert.deepEqual([0,1,2,3].map(i=>mask[i*2*N]),[128,64,128,0])
  }finally{view.dispose()}
})

test('overlapping locks blend by depth at the crown and ends from either orbit direction',()=>{
  // The pale outer lock crosses behind the other one on its way to the tips.
  // Their tips alone cannot determine which one covers the scalp in profile.
  const out=new Float32Array(2*stride)
  for(let j=0;j<N;j++){
    const y=1.7-j*.01
    out.set([.11-j*.002,y,-.01],j*3)
    out.set([.07+j*.002,y,.01],stride+j*3)
  }
  const fibers={out,ids:Uint16Array.of(0,1),shade:Float32Array.of(1,.7)}
  const camera=new T.PerspectiveCamera(),renderer={getCurrentViewport:v=>v.set(0,0,900,900)}
  for(const cut of ['custom','cascade']){
    const view=strands({},{out},settings(cut),null,fibers,{data:new Uint8Array(1)})
    const {mesh}=view,index=mesh.geometry.index
    const draw=degrees=>{
      camera.matrixWorldInverse.makeRotationY(-degrees*Math.PI/180)
      mesh.onBeforeRender(renderer,null,camera)
      return index.array.slice()
    }
    try{
      draw(0)
      const profile=draw(90)
      draw(180)
      assert.deepEqual(draw(90),profile,cut+' must not depend on orbit history')
      const version=index.version
      draw(90)
      assert.equal(index.version,version,'an unchanged view reuses the draw order')
      for(const degrees of [81,82,90,96,97,99]){
        const order=draw(degrees)
        assert.ok(order.indexOf(N*2)<order.indexOf(0),'the outer crown must cover the roots')
        assert.ok(order.indexOf(N*2-2)<order.indexOf(N*4-2),'the crossing reverses at the tips')
      }
      const opposite=draw(-90)
      assert.ok(opposite.indexOf(0)<opposite.indexOf(N*2),'opposite side sees the opposite lock')
      // The camera stays still while the first guide swings past the second.
      for(let j=0;j<N;j++)view.motion.image.data[4*j]=-.06
      view.motion.needsUpdate=true
      const moved=draw(-90)
      assert.ok(moved.indexOf(N*2)<moved.indexOf(0),'moving a guide changes the visible layer')
    }finally{view.dispose()}
  }
})

test('wide back view survives suspension and returns to the full front ordering',()=>{
  const {view,look}=fixture(),{mesh}=view
  const camera=new T.OrthographicCamera(-1,1,1,-1)
  const renderer={getCurrentViewport:v=>v.set(0,0,500,500)}
  const front=mesh.geometry.index.array.slice()
  try{
    view.update(look,true)
    camera.matrixWorldInverse.makeRotationY(Math.PI)
    mesh.onBeforeRender(renderer,null,camera)
    const count=mesh.geometry.drawRange.count
    assert.ok(count<front.length)
    const back=mesh.geometry.index.array.slice(0,count)
    view.suspend()
    view.resume()
    assert.equal(mesh.geometry.drawRange.count,count)
    assert.deepEqual(mesh.geometry.index.array.slice(0,count),back)
    view.suspend()
    view.update(look,false)
    view.resume()
    // Back locks now cover front ones, with the fill under the outer fibers
    // on both sides. Reversing every triangle would put the fill on top.
    const order=mesh.geometry.index.array
    assert.equal(mesh.geometry.drawRange.count,front.length)
    assert.deepEqual([0,1,2,3].sort((a,b)=>order.indexOf(a*2*N)-order.indexOf(b*2*N)),[0,1,3,2])
    camera.matrixWorldInverse.identity()
    mesh.onBeforeRender(renderer,null,camera)
    assert.deepEqual(mesh.geometry.index.array,front)
  }finally{view.dispose()}
})

test('thumbnail readback failure releases borrowed ribbons and never suspends a visible Strands view',()=>{
  const {view}=fixture()
  view.motion.image.data.fill(.15)
  const camera=new T.OrthographicCamera()
  camera.matrixWorldInverse.makeRotationY(Math.PI)
  view.mesh.onBeforeRender({getCurrentViewport:v=>v.set(0,0,500,500)},null,camera)
  const back=view.mesh.geometry.index.array.slice()
  const prev={}
  let target=prev
  const renderer={
    getRenderTarget:()=>target,setRenderTarget:t=>{target=t},
    render(scene){
      const hair=scene.children.find(o=>o.isMesh)
      assert.equal(hair.geometry,view.mesh.geometry)
      assert.equal(hair.geometry.attributes.position.count,4*2*N)
      assert.equal(hair.material.uniforms.motion.value.image.data[0],0)
      const order=hair.geometry.index.array
      assert.ok(order.indexOf(2*N)>order.indexOf(4*N),'a portrait sees the front lock over the back lock')
    },
    readRenderTargetPixels(){throw Error('readback failed')}
  }
  try{
    for(const suspended of [false,true]){
      if(suspended)view.suspend()
      const original=view.mesh.geometry
      assert.throws(()=>hairThumbnail(renderer,{view},'#ce9c67'),/readback failed/)
      assert.equal(view.suspended,suspended)
      assert.equal(target,prev)
      assert.ok(view.motion.image.data[0]>.14)
      if(suspended)assert.equal(view.mesh.geometry.index,null)
      else{
        assert.equal(view.mesh.geometry,original)
        assert.deepEqual(original.index.array,back)
      }
    }
  }finally{view.dispose()}
})

test('the strand view and its thumbnail draw a designed shell\'s tint corrected and any other groom\'s raw',()=>{
  const {view,look}=fixture()
  const shell={...look.groom,strandOnly:true,shellTint:true}
  let drawn
  const renderer={getRenderTarget:()=>null,setRenderTarget(){},
    render(scene){drawn=scene.children.find(o=>o.isMesh).material.uniforms.tint.value.clone()},
    readRenderTargetPixels(){throw Error('stop')}}
  const corrected=new T.Color(shellTint(look.hairColor)),raw=new T.Color(look.hairColor)
  assert.notDeepEqual(corrected,raw)
  try{
    for(const [groom,want] of [[shell,corrected],[look.groom,raw],[shell,corrected]]){
      view.update({...look,groom})
      assert.deepEqual(view.mesh.material.uniforms.tint.value,want)
      assert.throws(()=>hairThumbnail(renderer,{view},look.hairColor),/stop/)
      assert.deepEqual(drawn,want)
    }
  }finally{view.dispose()}
})
