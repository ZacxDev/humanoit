import {test} from 'node:test'
import assert from 'node:assert/strict'
import * as freckles from '../../src/app/match-image/freckles.js'
const {freckleScore,freckleLook,FRECKLED}=freckles
import {scene} from './fixtures/freckle-scene.mjs'
import {matchImage} from '../../src/app/match-image/index.js'
import {face} from './fixtures/match-image.mjs'

globalThis.window??=new EventTarget()

const measure=options=>{const {pixels,points}=scene(options);return freckleScore(pixels,points)}
const freckled=r=>r.score>=FRECKLED

test('round, faint, brown, isolated spots on the cheeks and nose count as freckles',()=>{
  const r=measure()
  assert.ok(freckled(r),'score '+r.score)
  assert.ok(freckleLook(r).values)
})

test('the same spots in grey are not freckles (hue)',()=>{
  const r=measure({tint:[1,1,1]})
  assert.ok(!freckled(r),'score '+r.score)
})

test('dark spots are moles or marks, not freckles (low-contrast cap)',()=>{
  const r=measure({depth:.3})
  assert.ok(!freckled(r),'score '+r.score)
})

test('short dashes are not freckles (elongated: a line runs out of the spot)',()=>{
  const r=measure({marks:'dashes'})
  assert.ok(!freckled(r),'score '+r.score)
})

test('a network of thin cracks is not freckles (line and tail)',()=>{
  for(const seed of [7,3]){
    const r=measure({marks:'none',crack:60,depth:.12,seed})
    assert.ok(!freckled(r),'seed '+seed+' score '+r.score)
  }
})

test('freckles crossed by cracks still count',()=>{
  assert.ok(freckled(measure({crack:60,depth:.06})))
})

test('brown spots on coarse skin texture do not count (a spot must stand out from its ring)',()=>{
  const r=measure({texture:.25})
  assert.ok(!freckled(r),'score '+r.score)
})

test('photo resolution, blur and framing gates give a reason instead of a score',()=>{
  assert.equal(measure({pupils:80}).reason,'face too small to see freckles')
  assert.equal(measure({blur:5}).reason,'photo too soft to see freckles')
  const {pixels,points}=scene()
  points[50]={...points[50],confidence:0}
  assert.equal(freckleScore(pixels,points).reason,'nose and cheeks not fully in view')
})

test('freckle controls are written only at or above the threshold, with spots on both cheeks and the nose',()=>{
  const spots=[.03,.036,.05].map(contrast=>({contrast})),at={cheeks:[3,3],nose:1}
  assert.deepEqual(freckleLook({score:15.9,spots,...at}),{reason:'no freckles found',score:15.9})
  assert.deepEqual(freckleLook({score:16,spots,count:3,...at}).values,{skinFreckles:40,skinFreckleDark:62})
  assert.deepEqual(freckleLook({score:20,spots,count:3,...at}).values,{skinFreckles:44,skinFreckleDark:62})
  assert.deepEqual(freckleLook({score:200,spots:[{contrast:.5}],count:1,...at}).values,{skinFreckles:90,skinFreckleDark:80})
  assert.deepEqual(freckleLook({reason:'face too small to see freckles'}),{reason:'face too small to see freckles'})
  // Stubble or wrinkles on one cheek: plenty of spots, one cheek nearly bare.
  assert.deepEqual(freckleLook({score:32,spots,cheeks:[14.5,1.75],nose:1}),{reason:'spots on one cheek only (stubble or wrinkles?)',score:32})
  assert.deepEqual(freckleLook({score:32,spots,cheeks:[2,2],nose:.5}).values,{skinFreckles:59,skinFreckleDark:62})
  assert.deepEqual(freckleLook({score:32,spots,cheeks:[2,2],nose:.25}),{reason:'no spots on the nose (wrinkles, stubble or pores?)',score:32})
  // Both cheeks but nothing on the nose (wrinkles round the eyes, pores).
  assert.deepEqual(freckleLook({score:21,spots,cheeks:[2.75,10],nose:0}),{reason:'no spots on the nose (wrinkles, stubble or pores?)',score:21})
  assert.deepEqual([FRECKLED,freckles.MIN_PUPILS,freckles.CHEEK_SPOTS,freckles.NOSE_SPOTS],[16,140,2,.5])
})

test('the measure reports where the spots are: both cheeks and the nose for a freckled face',()=>{
  const r=measure()
  assert.deepEqual([r.cheeks,r.nose],[[19,18.5],6.5])
  // Spots painted on one cheek only.
  const one=measure({only:'left'})
  assert.equal(one.cheeks[1],0)
  assert.equal(freckleLook(one).reason,'spots on one cheek only (stubble or wrinkles?)')
})

test('a 120-139 px face is too small: JPEG blocks and pores at the minimum scale read as spots',()=>{
  assert.equal(measure({pupils:135}).reason,'face too small to see freckles')
  assert.equal(measure({pupils:140}).reason,undefined)
})

// The orchestrator: a close-up front face photo; the appearance fit is a stub
// that changes nothing, so any freckle control comes from the measure.
async function drop(options){
  const {pixels,points}=scene(options),base=face({height:.32})
  const ids=new Set([468,473,50,280,6,197,195,5])
  const found={pose:null,face:{...base,points:base.points.map((p,i)=>ids.has(i)?points[i]:p),photo:{...pixels,ratio:1}}}
  const s={engine:'epic',attachments:{},head:{},look:{skin:'#c8a08c',skinFreckles:4,skinFreckleDark:52},angles:{}},toasts=[]
  const ctx={s,loading:false,pending:null,motion:{active:false},fixed:false,dom:{busy:{textContent:''}},snapshot:()=>structuredClone(ctx.s),
    async task(_,fn){ctx.loading=true;try{return await fn()}finally{ctx.loading=false}},edit(w){w(ctx.s)},notify:(...a)=>toasts.push(a)}
  await matchImage(ctx,{name:'p.jpg',type:'image/jpeg'},{decode:async()=>({image:{},release(){}}),detect:async()=>found,
    locked:async()=>false,bodyHeight:()=>1.7,pixels:()=>({data:new Uint8ClampedArray(4),width:1,height:1}),
    compute:async(_,[pair],f,scope,{base})=>({results:[],outcome:{state:base,placements:[[pair.key,{x:0,height:.3}]],changed:[]}}),
    appearance:async(_,state)=>({state,info:{skin:{changed:0}}}),hairStyles:async()=>[],groomFor:async()=>null})
  return {look:ctx.s.look,toast:toasts.at(-1)[0]}
}

test('a freckled photo writes the freckle controls in the one photo-match edit and says so',async()=>{
  const {look,toast}=await drop()
  assert.ok(look.skinFreckles>=30,'density '+look.skinFreckles)
  assert.notEqual(look.skinFreckleDark,52)
  assert.match(toast,/ · Freckles · \d+ spots · /)
})

test('an unfreckled photo keeps the freckle controls and the toast gives the reason',async()=>{
  const {look,toast}=await drop({marks:'none',crack:60,depth:.12})
  assert.equal(look.skinFreckles,4)
  assert.equal(look.skinFreckleDark,52)
  assert.match(toast,/ · Freckles skipped · no freckles found · /)
  assert.match((await drop({blur:5})).toast,/ · Freckles skipped · photo too soft to see freckles · /)
})
