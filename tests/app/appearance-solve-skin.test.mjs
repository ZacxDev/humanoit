// The skin loop's wiring in solve.js (fitSkin), with the studio probe replaced
// by a synthetic renderer: read(look) -> zone colours. Pins that the loop
// starts from the photo's seed skin, and that its best pass is applied only
// when it beats the unmatched render. Importing solve.js needs the local
// character packages (HUMANOIT_PACKAGES_ROOT), like match-image-seam.test.mjs.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {register} from 'node:module'

register('./fixtures/vite-url-loader.mjs',import.meta.url)
const {fitSkin}=await import('../../src/app/appearance/solve.js')

// Photo zones (sRGB medians) with a face-wide lit reading. Seed by hand:
// lit [168,124,104] + SKIN_SEED_LIFT [10,12,10] = [178,136,114] = #b28872.
const goal={lit:[168,124,104],cheek:[150,108,90],chin:[176,130,110],jaw:[160,118,98],
  under:[128,92,76],bridge:[186,140,120],lip:[170,90,88]}
const SEED='#b28872'
// The user's look before the fit, and the estimate handed to the loop: three
// skins pairwise distinct, and distinct from the seed and the app's default
// skins (#e7bba8, #ecb99a, #e3b098).
const BASE_SKIN='#6e4a3a',ESTIMATE_SKIN='#9c7a66'
const base={skin:BASE_SKIN,skinFlush:30,skinEye:40,lipMap:true,shade:'daylight'}
const state={look:base,other:'kept'}
const estimate={...base,shade:'studio',skinSource:'studio',skin:ESTIMATE_SKIN,skinFlush:31,skinEye:41}
const rgb=h=>[1,3,5].map(i=>parseInt(h.slice(i,i+2),16))

function harness(render){
  const reads=[],steps=[]
  const read=look=>{reads.push(look);return render(look)}
  const step=async label=>{steps.push(label)}
  return {reads,steps,read,step}
}

// A renderer whose zones follow the skin control (each zone a fixed fraction
// of it), so the loop can close on the photo. Its lip is fixed and far from
// the photo's: the user's look has a lip map (lipMap), so the lip must stay
// out of every score below.
const responsive=look=>{
  const c=rgb(look.skin),f=k=>c.map(v=>Math.round(v*k))
  return {lit:f(.92),cheek:f(.85),chin:f(.95),jaw:f(.9),under:f(.75),bridge:f(1),lip:[60,200,60]}
}

test('the loop starts from the seed skin, and a fit that beats the unmatched render is applied',async()=>{
  const h=harness(responsive)
  const r=await fitSkin(state,goal,estimate,h.read,h.step)
  // First read: the unmatched render of the user's own look.
  assert.equal(h.reads[0].skin,BASE_SKIN)
  assert.equal(h.reads[0].shade,'studio')
  // Second read: pass 1, the estimate with the seed skin (S4).
  assert.equal(h.reads[1].skin,SEED)
  assert.equal(h.reads[1].skinSource,'studio')
  assert.equal(h.reads[1].skinFlush,31)
  // Pass 2 by hand: the render's lit [164,125,105] vs the photo's [168,124,104],
  // .96 x [4,-1,-1] -> [182,135,113] = #b68771.
  assert.deepEqual(h.reads.map(l=>l.skin),[BASE_SKIN,SEED,'#b68771','#b78771','#b78771','#b78771'])
  // The fitted look is applied (F5, improving side): pass 3's look, the
  // first to reach the lowest error.
  assert.equal(r.info.changed,1)
  assert.notEqual(r.state,state)
  // Under-eye redness by hand (CIELAB a* from a separate scratch conversion):
  // photo under 12.51147; pass 1 render under .75 x #b28872 = [134,102,86],
  // a* 10.48551 -> 11 x 2.02596 = 22.3 -> 22; pass 2 .75 x #b68771 =
  // [137,101,85], a* 12.22192 -> 22 + 11 x .28955 = 25.2 -> 25.
  assert.deepEqual(r.state,{look:{...estimate,skin:'#b78771',skinFlush:43,skinEye:49,skinEyeRed:25},other:'kept'})
  // Unmatched render by hand: weighted |photo - render| over lit 3, cheek 3,
  // chin 1.8, jaw 1, under 1, bridge .5 = 1655.8 / 30.9.
  assert.equal(r.info.start,1655.8/30.9)
  assert.equal(r.info.end,3.789644012944984)
  assert.equal(r.info.reason,undefined)
  assert.deepEqual(h.steps,['Matching skin · 1 / 5','Matching skin · 2 / 5','Matching skin · 3 / 5',
    'Matching skin · 4 / 5','Matching skin · 5 / 5','Checking appearance'])
})

// A renderer where the user's own look already renders the photo exactly and
// every other control renders 30 brighter on every channel: the loop's best
// pass (error 30) is worse than the unmatched render (error 0).
const alreadyMatched=look=>{
  const off=look.skin===BASE_SKIN?0:30
  return Object.fromEntries(['lit','cheek','chin','jaw','under','bridge'].map(k=>[k,goal[k].map(v=>v+off)]))
}

test('a loop result worse than the unmatched render is not applied: the state is returned as given',async()=>{
  const h=harness(alreadyMatched)
  const r=await fitSkin(state,goal,estimate,h.read,h.step)
  assert.equal(h.reads[1].skin,SEED)
  assert.equal(r.state,state)
  assert.equal(r.state.look.skin,BASE_SKIN)
  assert.equal(r.info.changed,0)
  assert.equal(r.info.start,0)
  assert.equal(r.info.end,0)
  assert.equal(r.info.measured,r.info.initial)
  assert.deepEqual(r.info.initial.cheek,[150,108,90])
  assert.equal(r.info.reason,'Color fit did not improve.')
})

test('a render too dark to measure stops the fit before the loop runs',async()=>{
  const h=harness(()=>({lit:[8,8,8],cheek:[11,11,11],chin:[90,70,60],jaw:[90,70,60],
    under:[80,60,50],bridge:[100,80,70]}))
  await assert.rejects(fitSkin(state,goal,estimate,h.read,h.step),
    {message:'Unable to measure the skin. Check Studio lighting and textures.'})
  assert.equal(h.reads.length,1)
  assert.deepEqual(h.steps,[])
})
