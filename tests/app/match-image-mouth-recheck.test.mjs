// The mouth-state re-check after the width step (fit-iris.js
// recheckMouthState), on a stub stage whose detector returns canned synthetic
// mouths: recheck the contact and the ordinary score paths.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {register} from 'node:module'
import {Vector3} from 'three'
import {TEETH,parse,scene} from './fixtures/mouth-scene.mjs'

register('./fixtures/vite-url-loader.mjs',import.meta.url)
register('./fixtures/stub-detect-loader.mjs',import.meta.url)
const ROOT=process.env.MATCH_ROOT?'file://'+process.env.MATCH_ROOT+'/':new URL('../../',import.meta.url).href
const context=()=>new Proxy({},{get:(_,k)=>k==='createImageData'||k==='getImageData'?(w,h)=>({data:new Uint8ClampedArray(4*(w||1)*(h||1))}):()=>{}})
globalThis.document??={createElement:()=>({getContext:context,width:0,height:0})}
const {recheckMouthState}=await import(ROOT+'src/app/auto-align/fit-iris.js')
const {mouthAppearance}=await import(ROOT+'src/app/match-image/mouth-state.js')

// Eyes inside the scene's landmark box (the face crop is unchanged), for the geometry.
function withEyes(s){
  const pt=(x,y)=>({x:(x-100)/200,y:.5-y/200,confidence:1})
  Object.assign(s.points,{33:pt(55,50),133:pt(85,50),159:pt(70,46),145:pt(70,54),263:pt(145,50),362:pt(115,50),386:pt(130,46),374:pt(130,54)})
  return s
}
// Upper teeth over a full lower lip, and a bite (lower lip under the teeth to y 118).
const UPPER=withEyes(scene([[86,100,TEETH]],{inner:[86,100]})),BITE=withEyes(scene([[86,118,TEETH]],{inner:[86,100]}))
const BASELINE={name:'baseline',expression:{smile:.4,upperLip:.2},raw:{}}
const CHOSEN={name:'bite',expression:{smile:.4,upperLip:.5},raw:{jawBack:1,mouthLowerLipRollInL:1,mouthLowerLipRollInR:1}}

// The stage renders whichever model it was handed; the stub detector shows the bite scene for a model posed with the
// bite's raw channels, the upper-teeth scene otherwise.
function stage(chosenScene=BITE,baselineScene=UPPER){
  let last=null
  globalThis.stubDetect=async()=>{const s=last?.raw?.jawBack?chosenScene:baselineScene;return {photo:s.pixels,points:s.points}}
  const figure={group:{position:new Vector3()},update(m){last=m}}
  const renderer={getRenderTarget:()=>null,setRenderTarget(){},clear(){},readRenderTargetPixels(){},render(){}}
  return {stage:{renderer,figure,scene:{}},body:{jointNames:['head']},fitIdentity:(_,s)=>({raw:s.head.rawExpression,joints:[0,1.6,0]})}
}
const recheck=target=>recheckMouthState(stage(),{head:{expression:{}},look:{}},target,undefined,CHOSEN,BASELINE,async()=>{},parse)

test('recheck: contact survives a worse profile at the new width',async()=>{
  // The photo's profile is the upper-teeth one, but its shape reads as a bite: round 4 kept the bite here for its
  // shape alone.
  const photo={...mouthAppearance(UPPER.pixels,UPPER.points,parse),eye:.2667,teethCols:27,lowerLipRatio:1,opening:.14}
  const r=await recheck(photo)
  // About 4 rows where one has teeth and the other lips (teeth + lips): 8/12.
  assert.deepEqual(r,{keep:true,chosen:.6655,baseline:0,bite:true,drift:null,eyeDelta:0})
})

test('recheck: a bite still nearer than the baseline at the new width stays',async()=>{
  const photo=mouthAppearance(BITE.pixels,BITE.points,parse)
  const r=await recheck(photo)
  assert.deepEqual(r,{keep:true,chosen:0,baseline:.6655,bite:true,drift:null,eyeDelta:null})
})

test('recheck: losing the tuck vetoes a bite even when its profile wins',async()=>{
  const photo={...mouthAppearance(UPPER.pixels,UPPER.points,parse),lowerLipRatio:1}
  const ctx=stage(UPPER,BITE)
  const r=await recheckMouthState(ctx,{head:{expression:{}},look:{}},photo,undefined,
    CHOSEN,BASELINE,async()=>{},parse)
  assert.deepEqual(r,{keep:false,chosen:0,baseline:.6655,bite:false,drift:null,eyeDelta:null})
})

test('recheck: a score winner may retain contact when width alone barely changes the pose',async()=>{
  const photo={...mouthAppearance(UPPER.pixels,UPPER.points,parse),lowerLipRatio:1}
  // Both eyes open by 8/30 in the original scene. Shift both corners up
  // 12 pixels to put the new bite .12 spans above the baseline curve.
  const shifted=withEyes(scene([[86,118,TEETH]],{inner:[86,100]}))
  for(const i of [61,291])shifted.points[i].y+=.06
  const check=(curve,extra={})=>{
    const chosen={...CHOSEN,before:.3,after:.2,tried:[
      {name:'baseline',read:{geometry:{curve:-.07,eye:.2667}}},
      {name:'bite',read:{geometry:{curve,eye:.2667}}}
    ],...extra}
    return recheckMouthState(stage(shifted),{head:{expression:{}},look:{}},photo,undefined,
      chosen,BASELINE,async()=>{},parse)
  }
  const r=await check(.07)
  assert.equal(r.keep,true)
  assert.equal(r.bite,true)
  assert.equal(r.drift,.01)
  assert.ok(r.chosen>r.baseline)
  assert.equal((await check(.17)).keep,false)
  assert.equal((await check(.02)).keep,false) // originally within priority budget
  assert.equal((await check(.07,{after:.27})).keep,false)
  assert.equal((await check(.07,{name:'bite-'})).keep,false)
  assert.equal((await check(.07,{tried:[]})).keep,false)
})

test('width priority rechecks eye agreement against the same-width baseline',async()=>{
  const photo={...mouthAppearance(UPPER.pixels,UPPER.points,parse),lowerLipRatio:1,eye:.3}
  const shifted=withEyes(scene([[86,118,TEETH]],{inner:[86,100]}))
  for(const i of [159,386])shifted.points[i].y-=.002
  const r=await recheckMouthState(stage(shifted),{head:{expression:{}},look:{}},photo,undefined,
    CHOSEN,BASELINE,async()=>{},parse)
  assert.equal(r.keep,false)
  assert.equal(r.eyeDelta,.044667)
})
