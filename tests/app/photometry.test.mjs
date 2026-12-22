import assert from 'node:assert/strict'
import test from 'node:test'
import {lightTarget,searchLight} from '../../src/app/appearance/photometry.js'

function image(value){
  const width=360,height=320,data=new Uint8ClampedArray(width*height*4)
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const v=value(x,y)
    data.set([v,v,v,255],(y*width+x)*4)
  }
  return {data,width,height}
}

test('fixed cheek samples distinguish reversed shading with the same mean',()=>{
  const source=image(x=>x<180?90:160)
  const target=lightTarget(source,[80,50],[280,50],[180,272])
  assert.equal(target.score(source),0)
  assert.ok(target.score(image(x=>x<180?160:90))>30)
  const missing=image(()=>120)
  missing.data.fill(0)
  assert.equal(target.score(missing),Infinity)
  assert.equal(lightTarget(missing,[80,50],[280,50],[180,272]),undefined)
  assert.equal(lightTarget(source,[80,50],[138,50],[110,110]),undefined)
})

test('bounded light fit respects rejected geometry and retains the original state on no improvement',async()=>{
  const state={look:{keyPower:100},head:{anatomy:{right:{cheekCurve:95}}}}
  const cost=s=>Math.abs(112-s.look.keyPower)+Math.abs(100-s.head.anatomy.right.cheekCurve)
  const step=async()=>{}
  const result=await searchLight(state,cost,()=>false,step,30)
  assert.equal(result.state.look.keyPower,112)
  assert.equal(result.state.head,state.head)
  assert.equal(state.look.keyPower,100)
  const fit=await searchLight(result.state,cost,()=>true,step,30)
  assert.equal(fit.state.head.anatomy.right.cheekCurve,100)
  assert.equal(state.head.anatomy.right.cheekCurve,95)
  assert.equal((await searchLight(fit.state,cost,()=>true,step,30)).state,fit.state)
  await assert.rejects(searchLight(state,cost,()=>true,()=>{throw Error('cancelled')},30),/cancelled/)
})

test('light-only mode tests key direction while preserving every material and head setting',async()=>{
  const state={look:{lightAngle:18,skinScatter:5,skinRoughness:61},head:{anatomy:{left:{cheekCurve:-8}}}}
  const cost=s=>{
    assert.equal(s.head,state.head)
    assert.equal(s.look.skinScatter,5)
    assert.equal(s.look.skinRoughness,61)
    assert.ok(!('skinShadow' in s.look))
    return Math.abs(s.look.lightAngle+60)
  }
  const result=await searchLight(state,cost,()=>assert.fail('geometry changed'),()=>{},30,true)
  assert.equal(result.state.look.lightAngle,-60)
  assert.equal(state.look.lightAngle,18)
  assert.equal(result.info.end,0)
})

test('a lighting pass can choose another rig and turn it without touching the original',async()=>{
  const state={look:{light:'side',lightAngle:25},head:{}}
  const cost=s=>s.look.light==='front'?Math.abs(s.look.lightAngle-45):55
  const rigs=[{light:'front',lightAngle:0}]
  const result=await searchLight(state,cost,null,()=>{},30,true,rigs)
  assert.equal(result.state.look.light,'front')
  assert.equal(result.state.look.lightAngle,45)
  assert.deepEqual(state.look,{light:'side',lightAngle:25})
})
