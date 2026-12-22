import {test} from 'node:test'
import assert from 'node:assert/strict'
import {captureTake,takeTrack} from '../../src/motion/take.js'
import {previewDecoder} from '../../src/motion/preview-decode.js'
import {HEAD} from '../../src/head/archive.js'
const ctx={dynamics:{enabled:true}}
const voice={length:5.13,fps:50,face:true,sampler:()=>t=>({raw:Float32Array.of(t/6)})}
test('speech keeps every 50 Hz facial sample while the standing body moves across the loop',async()=>{
  const data=captureTake(ctx,voice,{voice:true})
  const raw=data.raw.slice()
  const track=await takeTrack(data)
  const sample=track.sampler({rig:{jointNames:['pelvis','head']}})
  const first=sample(0).rotations.slice()
  assert.notDeepEqual(sample(1.4).rotations,first)
  for(let i=0;i<data.count;i++)assert.equal(sample(i/50).raw[0],raw[i*263])
  assert.deepEqual(data.raw,raw)
})
test('a custom skeletal binding survives the worker boundary including the short final interval',async()=>{
  const clip={length:.17,fps:30,external:true,body:true,planted:true,sampler:()=>()=>({}),bind:()=> (t,d)=>{d[0]=t}}
  const data=captureTake({...ctx,model:{},runtime:{root:{jointNames:['pelvis']}}},clip)
  const track=await takeTrack(structuredClone(data))
  const d=new Float32Array(9)
  track.bind()(.17,d)
  assert.equal(d[0],Math.fround(.17))
  assert(track.external&&track.planted)
})
test('decoding a cached speech key restores face motion between two identical body keys',()=>{
  const xyz=()=>new Float32Array(3)
  const body={anchor:new Float32Array(HEAD*3),triangles:new Uint32Array()}
  const key=()=>({id:0,positions:[body.anchor,...Array.from({length:5},xyz)],strain:[],loads:[0,0],raw:new Float32Array(263),joints:xyz(),rotations:Float32Array.of(0,0,0,1)})
  const a=key(),b=key(),delta=new Int16Array(HEAD*3+15)
  delta[2]=1234
  a.expressions=[delta]
  const raw=new Float32Array(263*3)
  raw[263]=.75
  const decode=previewDecoder(body,[a,b],[{meshes:[]}],5,{count:3,raw})
  const f=decode({index:1})
  assert.equal(f.raw[0],.75)
  assert(Math.abs(f.positions[0][2]-.01234)<1e-6)
  assert.equal(decode({index:2}).raw[0],0)
  assert.equal(a.positions[0][2],0)
})
