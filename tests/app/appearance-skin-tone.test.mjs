import {test} from 'node:test'
import assert from 'node:assert/strict'
import * as tone from '../../src/app/appearance/skin-tone.js'
const {refineSkin}=tone
const litZones=(...a)=>tone.litZones?.(...a),TONE_ZONES=tone.TONE_ZONES

// Synthetic zone medians (sRGB). The photo's cheek is darker and redder than
// its chin and jaw, as on a side-lit, flushed face; the render, lit by the
// unfitted studio light, shows a brighter cheek over the same base tone.
const goal={
  chin:[204,166,150],jaw:[196,154,136],cheek:[172,124,104],
  under:[150,104,84],lip:[180,100,92],bridge:[186,138,118]
}
const look={skin:'#c8a08c',skinSun:35,skinFlush:30,skinEye:40,lipColor:'#b06060'}
const render=(over={})=>({...goal,cheek:[212,170,150],under:[176,124,112],...over})

test('a shaded, flushed photo cheek does not darken the base tone when chin and jaw already match',()=>{
  const next=refineSkin(look,goal,render(),1)
  assert.equal(next.skin,'#c8a08c')
})

test('the loop leaves sun pigment alone: cheek shading is not read as a tan',()=>{
  for(const gain of [1,.55])assert.equal(refineSkin(look,goal,render(),gain).skinSun,35)
})

test('the base tone follows the lit middle of the face: of chin, jaw, bridge and cheek, jaw and bridge (2nd and 3rd brightest)',()=>{
  // Photo luminance: chin 174 > jaw 162 > bridge 148 > cheek 134. Render chin 10
  // and jaw 20 darker: +.96(20+0)/2 = +9.6 -> +10 per channel.
  const m=render({chin:goal.chin.map(v=>v-10),jaw:goal.jaw.map(v=>v-20)})
  assert.deepEqual(litZones(goal),['jaw','bridge'])
  assert.equal(refineSkin(look,goal,m,1).skin,'#d2aa96')
  // The photo cheek is redder (G-R -48) than the render's (-42): flush +8.1.
  assert.equal(refineSkin(look,goal,m,1).skinFlush,38)
})

// A fair face resting on her hand: chin and jaw in shadow (the hand), a bluish
// highlight on the nose bridge, the lit skin on forehead and cheek.
const resting={...goal,forehead:[150,120,105],bridge:[175,175,190],cheek:[120,95,80],chin:[95,85,85],jaw:[65,60,55]}

test('shadowed chin and jaw do not set the base tone: the lit forehead and cheek do',()=>{
  assert.deepEqual(litZones(resting),['forehead','cheek'])
  // The render matches chin, jaw and bridge but its forehead and cheek are 20
  // darker: lighten by .96*20 = 19.2 -> +19 per channel.
  const m={...resting,forehead:resting.forehead.map(v=>v-20),cheek:resting.cheek.map(v=>v-20)}
  assert.equal(refineSkin(look,resting,m,1).skin,'#dbb39f')
  // And the render's shadowed jaw alone does not move it.
  assert.equal(refineSkin(look,resting,{...resting,jaw:[30,25,20],chin:[40,35,30]},1).skin,'#c8a08c')
})

test('a zone the render lacks is not used, and two zones fall back to their mean',()=>{
  const {forehead,...noForehead}=resting
  assert.deepEqual(litZones(resting,noForehead),['cheek','chin'])
  assert.deepEqual(litZones({chin:[1,1,1],jaw:[2,2,2]}),['jaw','chin'])
  assert.deepEqual(TONE_ZONES,['forehead','cheek','bridge','chin','jaw'])
})

test('the loop compares photo and render on zones both have: a render without a forehead reading is matched on cheek and chin',()=>{
  // The photo's lit pair is forehead and cheek, but the render has no forehead
  // reading, so both sides use cheek and chin. Its cheek and chin are 10
  // darker: lighten by .96*10 = 9.6 -> +10 per channel.
  const {forehead,...noForehead}=resting
  const m={...noForehead,cheek:resting.cheek.map(v=>v-10),chin:resting.chin.map(v=>v-10)}
  assert.equal(refineSkin(look,resting,m,1).skin,'#d2aa96')
})

test('zones rank by luminance, not by channel sum: a flushed red cheek ranks below a neutral chin of equal sum',()=>{
  // Sums: forehead 450 > cheek 440 > chin 420. Rec.709 luma: forehead 150 >
  // chin 140 > cheek 134.8 (red weighs .21, green .72).
  const flushed={bridge:[200,200,200],forehead:[150,150,150],cheek:[230,110,100],chin:[140,140,140],jaw:[90,90,90]}
  assert.deepEqual(litZones(flushed),['forehead','chin'])
})

test('the photo zones include the central forehead when the atlas covers it, and omit it (no error) when not',async()=>{
  const {measure,location}=await import('../../src/app/appearance/transfer.js')
  const {mapSize:N}=await import('../../src/skin/face-map.js')
  // Skin everywhere; the forehead band (y 33-43 mm, |x| < 14 mm) a lighter tone.
  const atlas=Array.from({length:N*N},(_,i)=>{const [x,y]=location(i);return Math.abs(x)<14&&y>33&&y<43?[220,190,170]:[150,110,90]})
  const z=measure(atlas)
  assert.deepEqual(z.forehead,[220,190,170])
  assert.deepEqual(z.chin,[150,110,90])
  const bare=measure(atlas.map((c,i)=>{const [x,y]=location(i);return y>30?undefined:c}))
  assert.equal('forehead' in bare,false)
  assert.deepEqual(bare.cheek,[150,110,90])
  // A sliver of forehead (fewer than the 24 samples every zone needs) is
  // omitted too, not read from a handful of pixels.
  const {patch}=await import('../../src/app/appearance/transfer.js')
  const sliver=atlas.map((c,i)=>{const [x,y]=location(i);return y>30&&!(Math.abs(x)<.3&&y>36&&y<40)?undefined:c})
  const n=patch(sliver,[0,38,14,5]).length
  assert.ok(n>0&&n<24,'fixture: the forehead patch has 1-23 samples, got '+n)
  assert.equal('forehead' in measure(sliver),false)
})
