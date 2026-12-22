import test from 'node:test'
import assert from 'node:assert/strict'
import {compactContacts} from '../../src/hair-studio/follower-contact.js'
import {settings,N,stride} from '../../src/hair-studio/curves.js'
import {strands} from '../../src/hair-studio/render.js'
import {simulate,dt,shakeForce} from '../../src/hair-studio/dynamics.js'
import {previewDecoder} from '../../src/motion/preview-decode.js'
import {openPreview} from '../../src/motion/preview-cache.js'

const points=N*150,size=Math.ceil(points/1024)*4096
const body={anchor:Float32Array.of(0,0,0,1,0,0,0,1,0),triangles:Uint32Array.of(0,1,2)}
const blank=new Float32Array(0),layouts=[{meshes:[]}]
function sample(...pairs){
  return {id:0,positions:[body.anchor,blank,blank,blank,blank,blank],strain:[],
    motion:new Float32Array(4*N),contact:Uint32Array.from(pairs),contactSize:size,
    joints:blank,rotations:blank,raw:blank,loads:[0,0]}
}
function geometry(){
  const src=new Float32Array(stride)
  return strands({src},{out:src},{...settings('bob'),density:points/N})
}

test('the slot directory matches every original byte through interpolation and seam-only contacts',()=>{
  const samples=[sample(0,0x017fff,1530,0xff8001),sample(1,0xff7f00,1530,0x71f610),sample()]
  samples[2].joinContacts=[,Uint32Array.of(points-1,0x8030ff),Uint32Array.of(2,0x817f01)]
  const original=previewDecoder(body,structuredClone(samples),layouts,3)
  const table=compactContacts(samples,points)
  const slots=structuredClone(table,{transfer:[table.buffer]})
  assert.equal(slots.length,points)
  assert.deepEqual([0,1,2,3,1530,points-1].map(i=>slots[i]),[1,2,3,0,4,5])
  const compact=previewDecoder(body,samples,layouts,3)
  let buffer
  for(let index=0;index<9;index++){
    const full=original({index}),result=compact({index,buffer})
    assert.equal(result.contact.length,4096)
    assert.equal(full.buffer.byteLength-result.buffer.byteLength,size-4096)
    if(buffer)assert.equal(result.buffer,buffer)
    buffer=result.buffer
    const expanded=new Uint8Array(size).fill(128)
    for(let i=0;i<points;i++)if(slots[i])
      expanded.set(result.contact.subarray(4*(slots[i]-1),4*slots[i]),4*i)
    assert.deepEqual(expanded,full.contact)
  }
})

test('the standard player keeps the immutable directory while recycling decoded frame buffers',()=>{
  const samples=[sample(1234,0x030201),sample(1235,0xfdfefd)]
  const contactSlots=compactContacts(samples,points)
  const decode=previewDecoder(body,samples,layouts,1)
  const head={anchor:blank,teeth:blank,eyeLeft:blank,eyeRight:blank,lashes:blank,raw:blank}
  const model={head,values:blank,positions:body.anchor,joints:blank,rotations:blank}
  const client={postMessage(request){this.onmessage({data:decode(request)})},release(){}}
  const player=openPreview(body,model,[],client,{layouts,count:2,fps:1,length:2,hairKey:'strands',contactSlots},decode({index:0}))
  const a=player.pose(0).preview,data=a.contact
  assert.equal(a.contactSlots,contactSlots)
  assert.equal(a.hairKey,'strands')
  assert.deepEqual([...data.subarray(0,4)],[129,130,131,128])
  const b=player.pose(1).preview
  assert.equal(b.contact,data)
  assert.equal(b.contactSlots,contactSlots)
  assert.deepEqual([...data.subarray(0,8)],[128,128,128,128,125,126,125,128])
  player.dispose()
})

test('the player copies both support keys before returning a sample to the worker',()=>{
  const samples=[sample(),sample(),sample()]
  const decode=previewDecoder(body,samples,layouts,1)
  const head={anchor:blank,teeth:blank,eyeLeft:blank,eyeRight:blank,lashes:blank,raw:blank}
  const model={head,values:blank,positions:body.anchor,joints:blank,rotations:blank}
  const key=i=>new Uint8Array(31428).fill(i)
  const first={...decode({index:0}),supportA:key(1),supportB:key(2),supportMix:.3}
  const client={postMessage(request){
    const next=decode(request)
    if(request.index===1)Object.assign(next,{supportA:key(2),supportB:key(3),supportMix:.6})
    this.onmessage({data:next})
  },release(){}}
  const player=openPreview(body,model,[],client,{layouts,count:3,fps:1,length:3},first)
  const {supportA,supportB,supportMix}=player.pose(0).preview
  first.supportA.fill(0);first.supportB.fill(0)
  assert.deepEqual(supportA,key(1))
  assert.deepEqual(supportB,key(2))
  assert.equal(supportMix,.3)
  const second=player.pose(1).preview
  assert.equal(second.supportA,supportA)
  assert.equal(second.supportB,supportB)
  assert.equal(supportB[0],3)
  assert.equal(second.supportMix,.6)
  const third=player.pose(2).preview
  assert.equal(third.supportA,undefined)
  assert.equal(third.supportB,undefined)
  player.dispose()
})

test('empty clips skip live drape and dense clips retain direct addressing',()=>{
  const empty=[sample()],slots=compactContacts(empty,points)
  assert.equal(slots.length,0)
  const frame=previewDecoder(body,empty,layouts,1)({index:0})
  assert.equal(frame.contact.length,0)
  const dense=sample()
  dense.contact=Uint32Array.from({length:points*2},(_,i)=>i%2?1:i/2)
  const before=dense.contact.slice()
  assert.equal(compactContacts([dense],points),undefined)
  assert.deepEqual(dense.contact,before)
  assert.throws(()=>compactContacts([sample(points,1)],points),/outside/)
  const view=geometry()
  try{
    const {slotMap,offsets,offsetMode}=view.mesh.material.uniforms
    assert.equal(offsetMode.value,0)
    view.useContact(frame.contact,slots)
    assert.equal(offsetMode.value,3)
    assert.equal(offsets.value.image.width,1)
    const table=compactContacts([sample(1920,1)],points)
    const data=new Uint8Array(4096).fill(128)
    view.useContact(data,table)
    const tex=slotMap.value,version=tex.version,clip=offsets.value
    assert.equal(offsetMode.value,2)
    assert.equal(tex.image.data.buffer,table.buffer)
    assert.equal(tex.image.data.length,tex.image.width*tex.image.height)
    assert.equal(clip.image.height,1)
    view.useContact(data,table)
    assert.equal(offsets.value,clip)
    assert.equal(slotMap.value.version,version)
    let released=0
    for(const t of [tex,clip])t.addEventListener('dispose',()=>released++)
    view.useContact(new Uint8Array(size))
    assert.equal(released,2)
    assert.equal(offsets.value.image.height,size/4096)
    assert.equal(offsetMode.value,1)
    view.useContact()
    assert.equal(offsetMode.value,0)
    assert.throws(()=>view.useContact(data),/Rebuild Dynamic/)
  }finally{view.dispose()}
})

test('tint and erasure update the existing strand buffer only when weights change',()=>{
  const view=geometry(),groom={...settings('bob'),density:points/N}
  const look={hairColor:'#abcabc',groom}
  try{
    const {accentWeight,position}=view.mesh.geometry.attributes
    groom.edits.push({op:'Tint',hits:[[0,1]]})
    view.update(look,true)
    assert.equal(accentWeight.getX(0),1)
    const version=accentWeight.version
    view.update(look,true)
    assert.equal(accentWeight.version,version)
    groom.edits.push({op:'Untint',hits:[[0,.5]]})
    view.update(look)
    assert.equal(accentWeight.array[0],128)
    groom.edits=[]
    view.update(look)
    assert.equal(accentWeight.getX(0),0)
    assert.equal(view.mesh.geometry.attributes.position,position)
    assert.equal(position.data.version,0)
  }finally{view.dispose()}
})

test('untrimmed authored strands share a ribbon and retain exact positions, taper, tint and wide spans',()=>{
  const count=81,ids=Uint16Array.from({length:count},(_,i)=>i%2)
  const out=Float32Array.from({length:count*stride},(_,i)=>i*.00001)
  const widths=Uint8Array.from({length:count*N},(_,i)=>i%256)
  const shade=Float32Array.from(ids,i=>i?.75:1)
  const fibers={out,ids,widths,shade,inner:new Uint8Array(count)}
  out.set([.2,1.55,0,.2,1.54,0],10*3)
  const groom=settings('bob')
  const view=strands({anchors:new Uint16Array(1)},{out:new Float32Array(2*stride)},groom,null,fibers)
  const {mesh}=view,{uniforms}=mesh.material
  try{
    const g=mesh.geometry
    assert.equal(g.instanceCount,count)
    assert.equal(g.index.count,6*(N-1))
    const {array}=g.attributes.fiber
    const data=uniforms.centers.value.image.data
    for(let i=0;i<count;i++){
      assert.equal(array[3*i],ids[i])
      assert.equal(array[3*i+1],shade[i])
      for(let j=0;j<N;j++){
        const p=i*N+j
        for(let d=0;d<3;d++)assert.equal(data[4*p+d],out[3*p+d])
        assert.equal(data[4*p+3],Math.fround(Math.max(.001,widths[p]/255)))
      }
    }
    assert.equal(array[2],(1<<10)|(1<<11))
    const draw=()=>mesh.onBeforeRender({getCurrentViewport:v=>v.set(0,0,800,800)})
    const initial=view.motion.version
    view.resetMotion()
    draw()
    assert.equal(view.motion.version,initial)
    assert.equal(uniforms.moving.value,false)
    view.motion.image.data[4]=.001
    view.motion.needsUpdate=true
    draw()
    assert.equal(uniforms.moving.value,true)
    view.resetMotion()
    draw()
    assert.equal(view.motion.image.data[4],0)
    assert.equal(uniforms.moving.value,false)
    groom.edits=[{op:'Tint',hits:[[1,.5]]}]
    view.update({groom,hairColor:'#555555'})
    assert.equal(g.attributes.accentWeight.count,count)
    assert.equal(g.attributes.accentWeight.array[1],128)
    let disposed=false
    uniforms.centers.value.addEventListener('dispose',()=>disposed=true)
    view.suspend()
    assert.ok(disposed)
    assert.equal(uniforms.centers.value,null)
    view.resume()
    assert.deepEqual(uniforms.centers.value.image.data,data)
    assert.equal(mesh.geometry.attributes.accentWeight.array[1],128)
  }finally{view.dispose()}
})

test('interleaved guides retain independent pinning and solve identically in a partial block',()=>{
  const holds=Float32Array.of(0,.12,.43,1,.9,.5,.01)
  const out=Float32Array.from({length:holds.length*stride},(_,i)=>Math.sin(i*.02)*.1)
  const groom=settings('bob')
  const all=simulate({out,holds},groom)
  const single=Array.from(holds,(_,i)=>simulate({
    out:out.slice(i*stride,(i+1)*stride),holds:holds.slice(i,i+1)
  },groom))
  for(let frame=0;frame<32;frame++){
    const t=frame*dt
    all.step(t,shakeForce(t))
    single.forEach((solver,i)=>{
      solver.step(t,shakeForce(t))
      assert.deepEqual(all.p.subarray(i*stride,(i+1)*stride),solver.p)
    })
  }
  assert.deepEqual(all.p.subarray(3*stride,4*stride),out.slice(3*stride,4*stride))
  assert.notDeepEqual(all.p.subarray(6*stride),out.slice(6*stride))
})
