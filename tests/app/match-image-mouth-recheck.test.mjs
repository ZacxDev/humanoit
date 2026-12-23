// The mouth-state re-check after the width step (fit-iris.js
// recheckMouthState), on a stub stage whose detector returns canned synthetic
// mouths: the chosen state stays only while it still beats the baseline.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {register} from 'node:module'
import {Vector3,Mesh,BufferGeometry,Float32BufferAttribute} from 'three'
import {buildDentition} from '../../src/head/dentition.js'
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
const CHOSEN={name:'bite',expression:{smile:.4,upperLip:.5},raw:{mouthLowerLipBiteL:1,mouthLowerLipBiteR:1}}

// The stage renders whichever model it was handed; the stub detector shows the bite scene for a model posed with the
// bite's raw channels, the upper-teeth scene otherwise.
function stage(){
  let last=null
  globalThis.stubDetect=async()=>{const s=last?.raw?.mouthLowerLipBiteL?BITE:UPPER;return {photo:s.pixels,points:s.points}}
  const figure={group:{position:new Vector3()},update(m){last=m}}
  const renderer={getRenderTarget:()=>null,setRenderTarget(){},clear(){},readRenderTargetPixels(){},render(){}}
  // Pose two synthetic quads in probe pixels. An optional gap is
  // independent of the canned detector's F2 read.
  const first=buildDentition().crowns[5].first
  renderer.render=(_,view)=>{
    function quad(top,bottom,lip){
      const g=new BufferGeometry(),p=[]
      for(const [x,y] of [[300,top],[340,top],[340,bottom],[300,bottom]])
        p.push(...new Vector3(x/320-1,1-y/384,0).unproject(view).toArray())
      g.setAttribute('position',new Float32BufferAttribute(p,3))
      g.setIndex([...Array(lip?0:first).fill(0),0,1,2,0,2,3])
      if(lip)g.setAttribute('lipBand',new Float32BufferAttribute(Array(4).fill([1,-1,1]).flat(),3))
      else g.userData.dental=true
      return new Mesh(g)
    }
    figure.mesh=quad(last.raw?.mouthLowerLipBiteL?384:385,410,true)
    const teeth=quad(370,384,false)
    figure.group.getObjectByName=()=>teeth
  }
  return {stage:{renderer,figure,scene:{}},body:{jointNames:['head']},fitIdentity:(_,s)=>({raw:s.head.rawExpression,joints:[0,1.6,0]})}
}
const recheck=target=>recheckMouthState(stage(),{head:{expression:{}},look:{}},target,undefined,CHOSEN,BASELINE,async()=>{},parse)

test('recheck: a confirmed bite keeps contact even when the baseline scores better',async()=>{
  // High-confidence selection only requires continued contact.
  const photo={...mouthAppearance(UPPER.pixels,UPPER.points,parse),teethCols:27,lowerLipRatio:1,opening:.14}
  const {reads,...r}=await recheck(photo)
  // Same scenes as below in reverse order. The legacy row score was .6655.
  assert.equal(reads.baseline.appearance.grid[13][40],'6')
  assert.equal(reads.chosen.appearance.grid[13][40],'7')
  assert.deepEqual(r,{keep:true,chosen:.4399,baseline:0})
})

test('recheck: a bite still nearer than the baseline at the new width stays',async()=>{
  const photo=mouthAppearance(BITE.pixels,BITE.points,parse)
  const {reads,...r}=await recheck(photo)
  assert.equal(reads.chosen.appearance.grid.length,27)
  assert.equal(reads.chosen.appearance.touching,40)
  assert.deepEqual(r,{keep:true,chosen:0,baseline:.4399})
})

test('width recheck: a one-sided bite that loses contact cannot win on distance alone',async()=>{
  const photo=mouthAppearance(UPPER.pixels,UPPER.points,parse)
  const ctx=stage()
  const r=await recheckMouthState(ctx,{head:{expression:{}},look:{}},photo,undefined,
    {...CHOSEN,name:'biteR',raw:{mouthLowerLipBiteL:0,mouthLowerLipBiteR:1}},CHOSEN,async()=>{},parse)
  assert.equal(r.reads.chosen.appearance.touching,0)
  assert.equal(r.chosen,0)
  assert.equal(r.baseline,.4399)
  assert.equal(r.keep,false)
})

test('refresh shadow maps for each mouth draw, including warmup, and invalidate for the viewport',async()=>{
  const ctx=stage(),renderer=ctx.stage.renderer
  const draws=[]
  renderer.shadowMap={enabled:true,autoUpdate:false,needsUpdate:false}
  renderer.render=()=>{draws.push(renderer.shadowMap.needsUpdate);renderer.shadowMap.needsUpdate=false}
  await recheckMouthState(ctx,{head:{expression:{}},look:{}},mouthAppearance(BITE.pixels,BITE.points,parse),
    undefined,CHOSEN,BASELINE,async()=>{},parse)
  assert.deepEqual(draws,[true,true,true])
  assert.equal(renderer.shadowMap.needsUpdate,true)
  assert.equal(renderer.shadowMap.autoUpdate,false)
})

test('main width path does not request candidate shadow refresh by default',async()=>{
  const {fitMouthWidth}=await import(ROOT+'src/app/auto-align/fit-iris.js')
  const ctx=stage(),renderer=ctx.stage.renderer,draws=[]
  renderer.shadowMap={enabled:true,autoUpdate:false,needsUpdate:false}
  renderer.render=()=>{draws.push(renderer.shadowMap.needsUpdate)}
  await fitMouthWidth(ctx,{head:{expression:{}},look:{}},.6,undefined,async()=>{})
  assert.deepEqual(draws,[false,false,false,false])
  assert.equal(renderer.shadowMap.needsUpdate,false)
})
