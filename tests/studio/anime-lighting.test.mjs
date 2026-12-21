import assert from 'node:assert/strict'
import test from 'node:test'
import {BufferAttribute,ShaderLib} from 'three'
import {topology} from '../../src/math/mesh.js'
import {animeGuidePass,animeNormalPass,animeUniforms,updateAnimeUniforms} from '../../src/studio/anime-lighting.js'
import {createSurface,garmentField} from '../../src/studio/fabric.js'

test('the anime studio neckline clears the portrait join and preserves the straps, midline and hem',()=>{
  // Synthetic rear shoulder section, with a step either side of the join.
  const anchor=new Float32Array([-.08,1.464,-.05,.08,1.464,-.05,.08,1.43,-.05,0,1.404,-.04,.14,1.44,-.04,.082,.735,0])
  const regions=Object.fromEntries(['bicep','elbow','forearm','wrist','hand'].map(k=>[k,new Float32Array(anchor.length/3)]))
  const body={anchor,regions,engine:'epic'}
  const regular=garmentField(body),anime=garmentField(body,{animeNeck:true})
  for(const i of [0,2]){
    assert.ok(regular[i]>0)
    assert.ok(anime[i]<-.003)
  }
  assert.ok(anime[4]>0)
  assert.deepEqual(anime.slice(6),regular.slice(6))
  for(let i=1;i<regular.length;i+=2)assert.equal(anime[i],regular[i])
  assert.deepEqual(garmentField(body),regular)
})

test('slider edits update stable uniforms, support stored pipelines and reset independently',()=>{
  const u=animeUniforms(),other=animeUniforms(),ink=u.animeInk
  const values=uniforms=>Object.values(uniforms).map(entry=>entry.value)
  updateAnimeUniforms(u,{pipelineSettings:{anime:{shadow:0,softness:35,warmth:NaN,ink:150,highlight:-1}}})
  assert.equal(u.animeInk,ink)
  assert.equal(u.animeInk.value,1)
  assert.equal(u.animeShadow.value,0)
  assert.equal(u.animeSoftness.value,35*.01)
  assert.equal(u.animeWarmth.value,.5)
  assert.equal(u.animeHighlight.value,0)
  updateAnimeUniforms(u,{animeShading:{ink:25},pipelineSettings:{anime:{ink:70}}})
  assert.equal(ink.value,.25)
  assert.equal(other.animeInk.value,.5)
  updateAnimeUniforms(u,{})
  assert.deepEqual(values(u),values(other))
  assert.equal(u.animeElevation.value,Math.PI/4)
  updateAnimeUniforms(u,{animeShading:{azimuth:220,elevation:-55,bands:0,detailInk:90,faceLight:NaN}})
  assert.equal(u.animeAzimuth.value,Math.PI)
  assert.equal(u.animeElevation.value,-Math.PI/6)
  assert.equal(u.animeBands.value,0)
  assert.equal(u.animeDetailInk.value,.9)
  assert.equal(u.animeFaceLight.value,.5)
})

function patch(){
  // A small crease at the centre and a disconnected triangle at the head.
  const points=[],triangles=[]
  for(let i=0;i<25;i++){
    points.push((i%5-2)*.02,1.1+Math.floor(i/5)*.02,0)
    if(i%5<4&&i<20)triangles.push(i,i+1,i+5,i+5,i+1,i+6)
  }
  points.push(0,1.55,0,.03,1.55,0,0,1.58,0)
  triangles.push(25,26,27)
  const normals=new Float32Array(points.length)
  for(let i=2;i<normals.length;i+=3)normals[i]=1
  normals.set([.6,0,.8],36)
  normals.set([.6,0,.8],75)
  const body={engine:'momentum',anchor:Float32Array.from(points),topology:topology(28,triangles),
    regions:{arms:new Float32Array(28),shirt:new Float32Array(28)}}
  return {body,normals}
}

test('lighting softens creases in pose without moving the mesh, face or source normals',()=>{
  const {body,normals}=patch(),source=normals.slice(),anchor=body.anchor.slice()
  const pass=animeNormalPass(body)
  const delta=new Float32Array(source.length)
  pass(normals,delta)
  assert.deepEqual(body.anchor,anchor)
  assert.deepEqual(normals,source)
  assert.ok(Math.abs(normals[36]+delta[36])<.1)
  assert.ok(delta.subarray(75).every(value=>value===0))
  const rotate=buffer=>buffer.map((v,k)=>k%3===0?buffer[k+2]:k%3===2?-buffer[k-2]:v)
  const expected=rotate(delta)
  pass(rotate(normals),delta)
  assert.ok(delta.every((v,i)=>Math.abs(v-expected[i])<1e-6))
})

test('guide follows changed normals only in Anime, with room for UV seams and no bake inputs',async t=>{
  const {body,normals}=patch()
  t.mock.method(globalThis,'fetch',async url=>new Response(new Uint8Array(url.endsWith('micro-normal.bin')?1024*1024*4:56)))
  const surface=await createSurface(body,{studio:true})
  t.after(()=>surface.material.dispose())
  const {uniforms:u,attributes:{animeGuide:guide}}=surface
  const normal=new BufferAttribute(normals,3)
  surface.animeNormals(normal)
  assert.equal(guide.version,0)
  u.animePreview.value=true
  surface.animeNormals(normal)
  assert.equal(guide.version,1)
  assert.ok(guide.getX(12)<-.5)
  surface.animeNormals(normal)
  assert.equal(guide.version,1)
  normal.setXYZ(12,0,0,1)
  normal.needsUpdate=true
  surface.animeNormals(normal)
  assert.equal(guide.version,2)
  assert.equal(guide.getX(12),0)
  assert.ok(Object.keys(surface.attributes).length+3<=16,'position, normal, UV and preview attributes')
  assert.doesNotMatch(surface.attrs+surface.assign,/animeGuide/i)
  const shader={uniforms:{},vertexShader:ShaderLib.standard.vertexShader,fragmentShader:ShaderLib.standard.fragmentShader}
  surface.material.onBeforeCompile(shader)
  assert.match(shader.vertexShader,/attribute vec4 animeGuide;/)
  assert.match(shader.fragmentShader,/if\(animePreview\)/)

  const values=()=>[...u.studioClayTint.value.toArray(),u.studioClayRoughness.value]
  const neutral=[1,1,1,.63]
  surface.updateClayShading({shade:'clay',clayShading:{tint:'#b8b8b9',roughness:72}})
  assert.deepEqual(values(),neutral)
  const pipelineSettings={clay:{tint:'#b80000',roughness:36}}
  surface.updateClayShading({shade:'clay',pipelineSettings})
  assert.deepEqual(values(),[1,0,0,.315])
  for(const shade of ['studio','rig','wire']){
    surface.updateClayShading({shade,pipelineSettings})
    assert.deepEqual(values(),neutral)
  }
})

test('back shading follows a moving hollow and clears flat, convex and disconnected areas',()=>{
  const {body,normals}=patch()
  body.engine='epic'
  for(let k=2;k<body.anchor.length;k+=3)body.anchor[k]=-.09
  const f=animeGuidePass(body),guide=new Float32Array(28*4)
  for(const sign of [1,0,-1]){
    const p=body.anchor.slice()
    for(let i=0;i<28;i++){
      const x=p[i*3],slope=-14*x*sign,len=Math.hypot(slope,1)
      p[i*3+2]+=x*slope*.5
      normals.set([slope/len,0,-1/len],i*3)
    }
    const source=p.slice()
    f(p,normals,guide)
    assert.deepEqual(p,source)
    assert.equal(guide[25*4+3],0)
    assert.equal(guide[12*4+3]>.1,sign===1)
    const turn=a=>a.map((x,i)=>i%3===0?a[i+2]:i%3===2?-a[i-2]:x)
    const before=guide.slice()
    f(turn(p),turn(normals),guide)
    for(let i=3;i<guide.length;i+=4)assert.ok(Math.abs(guide[i]-before[i])<1e-6)
  }
})
