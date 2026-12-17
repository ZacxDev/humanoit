// Seam: photo match → REAL appearance readers. Needs the local character
// packages (HUMANOIT_PACKAGES_ROOT), like auto-align.test.mjs.
//
// Covered with real code: matchImage (orchestrator), computeAppearance in
// 'brows' mode → fitBrows, fitCheeks, and createPortraitSampler's
// registration check, each called with the exact state/pair/detection the
// orchestrator hands its appearance step.
// Not covered here: computeAlign itself (MediaPipe needs a browser canvas, so
// the face fit is a stand-in returning a registration), computeAppearance's
// 'skin'/'cheeks' projection and the sampler's rendering (both need WebGL).
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {register} from 'node:module'
import {face} from './fixtures/match-image.mjs'

register('./fixtures/vite-url-loader.mjs',import.meta.url)
const ROOT=process.env.MATCH_ROOT?'file://'+process.env.MATCH_ROOT+'/':new URL('../../',import.meta.url).href
const {matchImage}=await import(ROOT+'src/app/match-image/index.js')
const {computeAppearance}=await import(ROOT+'src/app/appearance/solve.js')
const {fitCheeks}=await import(ROOT+'src/app/appearance/cheeks.js')
const {createPortraitSampler}=await import(ROOT+'src/app/auto-align/portrait-sampler.js')
globalThis.window??=new EventTarget()

const registration={x:.01,y:.02,height:.3,rotation:1.5}
function setup(attachments){
  const s={engine:'epic',name:'Seam',attachments,head:{values:{}},look:{skin:'#c89173'},angles:{},pose:'a',targets:{}}
  const toasts=[],edits=[],seen=[]
  const ctx={s,loading:false,pending:null,motion:{active:false},fixed:false,dom:{busy:{textContent:''}},
    body:{triangles:[],head:null},snapshot:()=>structuredClone(ctx.s),
    async task(_,fn){ctx.loading=true;try{return await fn()}finally{ctx.loading=false}},
    edit(write,phase,options){edits.push(options);write(ctx.s)},notify:(...a)=>toasts.push(a)}
  const photo={width:64,height:64,ratio:1,reverse:false,data:new Uint8ClampedArray(64*64*4)}
  const detection={...face({height:.3}),photo}
  const deps={decode:async()=>({image:{src:'blob:x'},release(){}}),detect:async()=>({pose:null,face:detection}),
    locked:async()=>false,bodyHeight:()=>1.8,pixels:()=>({data:new Uint8ClampedArray(4),width:1,height:1}),
    compute:async(_,[pair],isFace,scope,{base})=>({results:[{mode:'face',changed:0}],
      outcome:{state:base,placements:[[pair.key,registration]],changed:[]}}),
    async appearance(ctx,state,pair,data,mode,step){
      seen.push({slot:state.attachments.faceReferenceFront,item:pair.item()})
      const cheeks=await fitCheeks(ctx,state,[],null,step)
      const brows=await computeAppearance(ctx,state,pair,data,'brows',step)
      let sampler
      try{await createPortraitSampler(ctx,state,data)}catch(e){sampler=e.message}
          seen.at(-1).reasons={cheeks:cheeks.info.reason,brows:brows.info.brows.reason,sampler}
      return {state,info:{cheeks:cheeks.info,brows:brows.info.brows}}
    }}
  return {ctx,deps,toasts,edits,seen}
}

test('appearance readers get the photo registration on a state with NO faceReferenceFront; it stays absent',async()=>{
  const {ctx,deps,toasts,seen}=setup({})
  await matchImage(ctx,{name:'me.jpg',type:'image/jpeg'},deps)
  assert.equal(seen.length,1)
  const {slot,reasons}=seen[0]
  assert.deepEqual({height:slot.height,x:slot.x,y:slot.y,rotation:slot.rotation},registration)
  // Each reader got past its registration check (to its own next reason).
  assert.equal(reasons.cheeks,'Both cheeks need to be visible in Front.')
  assert.notEqual(reasons.brows,'Use a clear front face reference.')
  assert.doesNotMatch(String(reasons.sampler),/Align the front face/)
  assert.ok(!toasts.some(([,error])=>error),JSON.stringify(toasts))
  assert.deepEqual(ctx.s.attachments,{})
})

test("a user's existing faceReferenceFront survives a photo drop byte-identical",async()=>{
  const mine={name:'mine.jpg',id:'a'.repeat(64),height:.27,x:-.03,y:.01,rotation:-2,flip:true,camera:{ortho:false,focal:85,size:100,yaw:4,pitch:0,roll:0,x:0,y:0}}
  const {ctx,deps,seen}=setup({faceReferenceFront:structuredClone(mine),referenceFront:{name:'b',height:1.8,x:0,y:0,flip:false}})
  const before=JSON.stringify(ctx.s.attachments)
  await matchImage(ctx,{name:'me.jpg',type:'image/jpeg'},deps)
  // The readers saw the photo's registration, not the user's slot...
  assert.equal(seen[0].slot.height,.3)
  assert.equal(seen[0].slot.camera,undefined)
  // ...and the committed project keeps the user's own.
  assert.equal(JSON.stringify(ctx.s.attachments),before)
})

test('an exception inside a step is a readable toast naming the step, and nothing is applied',async()=>{
  const {ctx,deps,toasts,edits}=setup({})
  const before=structuredClone(ctx.s)
  deps.appearance=async()=>{throw new TypeError("Cannot read properties of undefined (reading 'camera')")}
  await matchImage(ctx,{name:'me.jpg',type:'image/jpeg'},deps)
  assert.deepEqual(toasts,[["Appearance failed: Cannot read properties of undefined (reading 'camera'). Nothing was applied.",true]])
  assert.equal(edits.length,0)
  assert.deepEqual(ctx.s,before)
})

test('the real brow fit skips when the photo match marks brows hidden by hair',async()=>{
  const {ctx,deps,seen}=setup({})
  const inner=deps.appearance
  let reason
  deps.appearance=async(ctx,state,pair,data,mode,step)=>{
    const r=await computeAppearance(ctx,state,pair,{...data,browsHidden:true},'brows',step)
    reason=r.info.brows.reason
    return inner(ctx,state,pair,data,mode,step)
  }
  await matchImage(ctx,{name:'me.jpg',type:'image/jpeg'},deps)
  assert.equal(reason,'Brows hidden by hair.')
  assert.equal(seen.length,1)
})
