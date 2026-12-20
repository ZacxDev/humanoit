import test from 'node:test'
import assert from 'node:assert/strict'
import {pigmentMark} from '../../scripts/fit/portrait-mark.mjs'
import {mapSize as N,packFaceMap,unpackFaceMap} from '../../src/skin/face-map.js'

const raw=new Uint8Array(N*N*3).fill(22)
const look={faceMap:packFaceMap(raw),shade:'studio',skinSource:'studio',skinMapDepth:100}
const cheek=174*N+263,eye=239*N+261
function sample(params={},reverse=false,settings={}){
  const uv={px:[],py:[],depth:[]}
  for(const i of [cheek,eye,cheek+1,cheek+2]){
    uv.depth[i]=i!==cheek+1?88:0
    uv.px[i]=i===cheek+2?47:11;uv.py[i]=14
  }
  return pigmentMark({...look,...settings},uv,{width:100,height:150,reverse},
    {x:reverse?176.5:22.5,y:28.5,radius:7,amount:.75,...params},200,300)
}

test('scale and detector flip project to the same cheek, leaving eyes and hidden skin unchanged',()=>{
  for(const reverse of [false,true]){
    const {faceMap,changed}=sample({},reverse)
    assert.deepEqual(changed,[cheek])
    const expected=raw.slice()
    expected[cheek*3]=191
    assert.deepEqual(unpackFaceMap(faceMap),expected)
    assert.deepEqual(unpackFaceMap(look.faceMap),raw)
  }
})

test('reject ineffective, misplaced and broad strokes and disabled pigment maps',()=>{
  for(const mark of [{amount:0},{amount:1.1},{x:NaN},{x:75},{y:-1},{radius:11},{amount:.01}])
    assert.throws(()=>sample(mark))
  for(const setting of [{shade:'clay'},{skinMapDepth:0},{faceMap:null},{skinSource:'creator'},{renderStyle:'anime'}])
    assert.throws(()=>sample({},false,setting),/Photo freckles/)
})

test('reopened Studio appearance may omit the default skinSource',()=>{
  assert.deepEqual(sample({},false,{skinSource:undefined}).changed,[cheek])
})
