import {test} from 'node:test'
import assert from 'node:assert/strict'
import * as tone from '../../src/app/appearance/skin-tone.js'
import {toLab} from '../../src/math/cielab.js'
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

// Face-wide lit skin. Indices 0..99: skin [c, c/2, c/4], c = 100..199
// (saturation .75, luma .5882c). 100..107: desaturated [100,96,92] (saturation
// .08, luma 96.9, under the glare cap). 108..113: saturated but over-bright
// [250,125,62] (luma 147). 114..117: confidence .2, below LIT_CONFIDENCE.
// Confident set 114: upper-median saturation .75 (floor .525 drops 100..107);
// upper-median luma 92.4 (cap 106.3 drops 108..113 and skin c > 180); the
// remaining 81 skin texels c 100..180, brightest LIT_FRACTION .5 = 41: c 180
// down to 140, i.e. indices 80..40. (Expected values from a separate scratch
// computation, not from the code under test.)
const litPhoto=[...Array.from({length:100},(_,i)=>{const c=100+i;return [c,c/2,c/4]}),
  ...Array(8).fill([100,96,92]),...Array(6).fill([250,125,62]),...Array(4).fill([255,200,100])]
const litWeight=i=>i>=114?.2:1

test('lit texels: confident skin, neither desaturated nor over-bright (glare), the brightest half by photo luma',()=>{
  const ids=tone.litTexels(litPhoto,litWeight)
  assert.equal(ids.length,41)
  assert.deepEqual([ids[0],ids.at(-1)],[80,40])
  assert.ok(ids.every(i=>i<100),'no desaturated, glare or low-confidence texel')
  assert.equal(tone.litTexels(litPhoto.slice(0,20),litWeight),null,'too few confident texels: no reading')
})

test('lit tone: per-channel median over the same texels on either atlas; texels the render lacks are skipped',()=>{
  const ramp=Array.from({length:40},(_,i)=>[i,i,i]),ids=Array.from({length:30},(_,i)=>i)
  assert.deepEqual(tone.litTone(ramp,ids),[15,15,15])
  // The render, 20 lighter and missing texels 0..4: upper median of 5..29 is 17, +20.
  const render=ramp.map((c,i)=>i<5?undefined:c.map(v=>v+20))
  assert.deepEqual(tone.litTone(render,ids),[37,37,37])
  assert.equal(tone.litTone(render,ids.slice(0,10)),null)
})

test('the loop matches the face-wide lit skin when both sides have it, and falls back to the lit zones when not',()=>{
  // Zones identical on both sides, lit skin 10 darker on the render: +.96*10 -> +10.
  const g={...resting,lit:[180,150,130]},m={...resting,lit:[170,140,120]}
  assert.equal(refineSkin(look,g,m,1).skin,'#d2aa96')
  // No render lit reading: the zones (identical) decide, no change.
  assert.equal(refineSkin(look,g,{...resting,lit:null},1).skin,'#c8a08c')
})

test('skin hue floor: a magenta-cast target is rotated up to 19.8° keeping L* and C*; warm skin is untouched',()=>{
  assert.equal(tone.SKIN_HUE_FLOOR,19.8)
  assert.deepEqual(tone.hueFloor([151,119,124]).map(Math.round),[152,119,120])
  const lab=toLab(tone.hueFloor([151,119,124]))
  assert.equal(+(Math.atan2(lab[2],lab[1])*180/Math.PI).toFixed(1),19.8)
  assert.deepEqual(tone.hueFloor([200,150,120]),[200,150,120])
  assert.deepEqual(tone.hueFloor([120,120,120]),[120,120,120],'grey has no hue to move')
})

test('the hue floor uses the app\'s one Lab converter: its output reads 19.8° there, L* and C* unchanged',()=>{
  // With its own 4-digit converter the floor's output read 19.83-19.86° through the
  // app's converter (the one the hair gate uses), not 19.8°.
  for(const c of [[151,119,124],[200,150,160],[120,90,100],[230,200,205]]){
    const before=toLab(c),after=toLab(tone.hueFloor(c))
    assert.ok(Math.abs(Math.atan2(after[2],after[1])*180/Math.PI-19.8)<.001,`${c}: hue ${Math.atan2(after[2],after[1])*180/Math.PI}`)
    assert.ok(Math.abs(after[0]-before[0])<1e-3,`${c}: L*`)
    assert.ok(Math.abs(Math.hypot(after[1],after[2])-Math.hypot(before[1],before[2]))<1e-3,`${c}: C*`)
  }
})

test('the first skin control is seeded from the face-wide lit skin when the photo has it, lifted 10/12/10',()=>{
  const seedSkin=g=>tone.seedSkin?.(g)
  // lit [180,150,130] + [10,12,10] = [190,162,140] = #bea28c, whatever the zones say.
  assert.equal(seedSkin({...resting,lit:[180,150,130]}),'#bea28c')
  // No lit reading: the lit zones (forehead, cheek) mean [135,107.5,92.5] + lift = [145,119.5,102.5] -> #917867.
  assert.equal(seedSkin({...resting,lit:null}),'#917867')
  assert.equal(seedSkin(resting),'#917867')
})

test('the unmatched render is scored at the loop\'s reach: a best pass that beats it there is kept',()=>{
  const fitOutcome=(...a)=>tone.fitOutcome?.(...a)
  const z=c=>({cheek:c,chin:c,jaw:c,under:c,bridge:c,lit:c})
  const g=z(clipGoal),initial=z([218,185,162]),s={skin:218/231}
  // The unmatched (yellow) render scores 5.880 at the reach (hand-computed above) and 5 at the full
  // target. A best pass at 5.5 beats it only at the reach.
  const kept=fitOutcome(g,initial,{error:5.5,scale:s},true)
  assert.deepEqual({...kept,start:+kept.start.toFixed(3)},{improved:true,start:5.88,end:5.5})
  const lost=fitOutcome(g,initial,{error:6,scale:s},true)
  assert.deepEqual({...lost,start:+lost.start.toFixed(3),end:+lost.end.toFixed(3)},{improved:false,start:5.88,end:5.88})
  // No pin: the full target, 5.
  assert.deepEqual(fitOutcome(g,initial,{error:5.5,scale:{skin:1}},true),{improved:false,start:5,end:5})
  // A tie is not an improvement: the look is left unchanged.
  assert.equal(fitOutcome(g,initial,{error:5,scale:{skin:1}},true).improved,false)
  // A fitted lip counts in the start score: lip [240,110,100] vs [200,100,90] at reach 1 adds
  // 2 x 60 over weight 3 x 2. Hand-computed: (10.3 x 17.6407 + 120) / 36.9 = 8.176; kept lips: 5.880.
  const gl={...g,lip:[240,110,100]},il={...initial,lip:[200,100,90]}
  const fitted=fitOutcome(gl,il,{error:6,scale:s},false)
  assert.deepEqual({...fitted,start:+fitted.start.toFixed(3)},{improved:true,start:8.176,end:6})
  assert.equal(fitOutcome(gl,il,{error:6,scale:s},true).improved,false,'kept lips: the lip is not scored')
})

// Red-channel clip. A very fair photo asks for more red than the material
// renders with the skin control at #ff; correcting each channel on its own,
// the loop then matched green and blue and the render went light and yellow.
// Expected values below are hand-computed or from an independent scratch model
// of the loop (Python), never from this code.
const clipGoal=[231,186,163]

test('reach: a channel pinned at 255 with its render short scales the target to what it renders; else 1',()=>{
  const reachScale=(...a)=>tone.reachScale?.(...a)
  // 218/231
  assert.equal(+reachScale('#ffe0c0',clipGoal,[218,185,162]).toFixed(5),.94372)
  assert.equal(reachScale('#fee0c0',clipGoal,[218,185,162]),1,'254 is not pinned')
  assert.equal(reachScale('#ffe0c0',[210,186,163],[218,185,162]),1,'pinned, but the render already reaches the target')
  assert.equal(reachScale('#ff8080',[0,120,100],[0,110,90]),1,'pinned with nothing asked or rendered: no 0/0')
  // Two pinned channels: red reaches 200/240 = .8333, green 225/250 = .9: the tighter wins.
  assert.equal(+reachScale('#ffff80',[240,250,100],[200,225,90]).toFixed(5),.83333)
})

test('a pinned red channel lowers green and blue with it instead of raising them (the hue holds)',()=>{
  // Scaled target [218, 175.53, 153.83]; G 224 + .96(175.53-185) = 214.9, B 192 + .96(153.83-162) = 184.2.
  // Per channel (before): G 224 + .96 = 225, B 193 -> #ffe1c1.
  const g={...resting,lit:clipGoal},m={...resting,lit:[218,185,162]}
  const scale={skin:tone.reachScale('#ffe0c0',clipGoal,[218,185,162])}
  assert.equal(refineSkin({...look,skin:'#ffe0c0'},g,m,1,scale).skin,'#ffd7b8')
  // Without a reach (scale 1) the step is per channel and goes yellow.
  assert.equal(refineSkin({...look,skin:'#ffe0c0'},g,m,1).skin,'#ffe1c1')
})

test('the loss judges a render against the reachable target: with red pinned, the hue-kept render beats the yellow one',()=>{
  const z=c=>({cheek:c,chin:c,jaw:c,under:c,bridge:c,lit:c})
  const g=z(clipGoal),yellow=z([218,185,162]),kept=z([218,175,154]),s={skin:218/231}
  // Hand-computed: yellow |175.53-185|+|153.83-162| = 17.64 / 3 = 5.880; kept .5325+.1732 = .706 / 3 = .235.
  assert.equal(+tone.skinLoss(g,yellow,true,s).toFixed(3),5.880)
  assert.equal(+tone.skinLoss(g,kept,true,s).toFixed(3),.235)
  // Against the full target (no pin) the yellow render wins: 15/3 = 5 vs 33/3 = 11.
  assert.equal(tone.skinLoss(g,yellow,true),5)
  assert.equal(tone.skinLoss(g,kept,true),11)
  // Invariant guard (not a regression test): the lip is scored against the photo lip unscaled, whatever
  // the skin's reach. Lit [150,120,100] at reach .8 is [120,96,80], rendered exactly; lip [240,110,100]
  // vs [200,100,90]: 2(40+10+10) / (3 x 3 + 3 x 2) = 8.
  const lg={lit:[150,120,100],lip:[240,110,100]},lm={lit:[120,96,80],lip:[200,100,90]}
  assert.equal(+tone.skinLoss(lg,lm,false,{skin:.8}).toFixed(6),8)
})

// Stand-in studio render: every zone is the control's colour, except that red
// renders no higher than 218 (the material's ceiling for this photo).
const ceiling=(top,key='skin')=>look=>{
  const c=[1,3,5].map(i=>parseInt(look[key].slice(i,i+2),16)),r=[Math.min(c[0],top),c[1],c[2]]
  return key==='skin'?{cheek:r,chin:r,jaw:r,under:r,bridge:r,lit:r}:r
}

test('the loop on a red ceiling ends on the photo hue, not yellow: the pin found in one pass rescores the best so far',async()=>{
  const g={cheek:clipGoal,chin:clipGoal,jaw:clipGoal,under:clipGoal,bridge:clipGoal,lit:clipGoal}
  const best=await tone.skinPasses(g,ceiling(218),{...look,lipMap:true,skin:'#e7bbaa'},true)
  // Scratch model: per-channel loop ends on #f3baa3 (render 218/186/163, G/R .853 vs the photo's .805);
  // with the reach it latches 218/231 at pass 3 and ends on #f3b29c (render 218/178/156, G/R .817).
  assert.equal(best.look.skin,'#f3b29c')
  assert.deepEqual(best.measured.lit,[218,178,156])
  assert.equal(+best.scale.skin.toFixed(5),.94372)
})

// The lip colour is a partial coat (lipTint = coverage); below full coverage the
// lip tissue shows through, a floor the colour control cannot go under. smilefreck's
// red lipstick: photo lip [218,15,56], rendered [218,67,72] at #c50000, coverage 65.
const lipGoal=[218,15,56]
test('a lip channel at control 0 with its render above the photo raises the coat to full coverage',()=>{
  const g={...resting,lip:lipGoal},m={...resting,lip:[218,67,72]}
  // Colour: R 197 + 1.48(218-218) = 197; G 0 - 48 (step limit) -> 0; B 0 + 1.48(56-72) -> 0: #c50000.
  const next=refineSkin({...look,lipColor:'#c50000',lipTint:65},g,m,1)
  assert.equal(next.lipColor,'#c50000')
  assert.equal(next.lipTint,100)
  // Not pinned: green control 1 (the colour can still go down).
  assert.equal(refineSkin({...look,lipColor:'#c50100',lipTint:65},g,{...m,lip:[218,67,56]},1).lipTint,65)
  // At 0 but the render is not above the photo there (green 15 = 15, blue 56 = 56).
  assert.equal(refineSkin({...look,lipColor:'#c50000',lipTint:65},g,{...m,lip:[218,15,56]},1).lipTint,65)
  // Red at control 0 with its render above the photo counts as well (any channel, red included).
  assert.equal(refineSkin({...look,lipColor:'#004040',lipTint:65},{...resting,lip:[10,60,60]},
    {...resting,lip:[40,60,60]},1).lipTint,100,'red at 0, render 40 above photo 10')
  // The loop has already tried the jump (cover false): the coat stays where it is.
  assert.equal(refineSkin({...look,lipColor:'#c50000',lipTint:65},g,m,1,undefined,false).lipTint,65)
  // Lip map kept (keepLips): neither the lip colour nor its coverage is touched.
  const kept=refineSkin({...look,lipMap:true,lipColor:'#c50000',lipTint:65},g,m,1)
  assert.equal(kept.lipColor,'#c50000')
  assert.equal(kept.lipTint,65)
})

test('the loop reaches a lipstick red beyond the partial coat: full coverage, then the colour is refit',async()=>{
  // Stand-in coat: lip render = t x control + (1 - t) x tissue [200,160,150], t = lipTint/100; skin
  // renders exactly at the photo. Scratch model (Python, independent of this code): from #be001a at
  // 65 the coat goes to 100 after pass 0 and the loop ends on #da0f38, render [218,15,56], error 0.
  // Without the coverage step it ends on #e40005 at 65, render [218.2,56,55.75], error 2.24661.
  const tissue=[200,160,150]
  const read=l=>{const c=[1,3,5].map(i=>parseInt(l.lipColor.slice(i,i+2),16)),t=l.lipTint/100
    return {cheek:clipGoal,chin:clipGoal,jaw:clipGoal,under:clipGoal,bridge:clipGoal,lit:clipGoal,
      lip:c.map((v,i)=>t*v+(1-t)*tissue[i])}}
  const g={cheek:clipGoal,chin:clipGoal,jaw:clipGoal,under:clipGoal,bridge:clipGoal,lit:clipGoal,lip:lipGoal}
  const best=await tone.skinPasses(g,read,{...look,skin:'#e7baa3',lipColor:'#be001a',lipTint:65},false)
  assert.equal(best.look.lipColor,'#da0f38')
  assert.equal(best.look.lipTint,100)
  assert.deepEqual(best.measured.lip,[218,15,56])
  assert.equal(best.error,0)
})

test('a full-coverage jump that loses is not retried: the loop refines the skin on at the old coverage',async()=>{
  // Skin renders .9 x control + 10 on every zone; lip coat as above (tissue [200,160,150]); photo lip
  // [150,40,40]. Scratch model (Python, independent of this code): pass 2 carries the jump (#7b0000 at
  // 100, skin #f5c3aa) and loses (6.07859 vs 4.39919). Proposed once, the loop ends on skin #f4c3a9, lip
  // #7d0000 at 65, error 2.39404. Re-proposed from the 65 pass every time, passes 2-4 all carry it and all
  // lose, and the loop ends on pass 1: skin #efc1a9, lip #840000, error 4.39919.
  const tissue=[200,160,150],hexes=h=>[1,3,5].map(i=>parseInt(h.slice(i,i+2),16))
  const read=l=>{const s=hexes(l.skin).map(v=>.9*v+10),t=l.lipTint/100
    return {cheek:s,chin:s,jaw:s,under:s,bridge:s,lit:s,lip:hexes(l.lipColor).map((v,i)=>t*v+(1-t)*tissue[i])}}
  const g={cheek:clipGoal,chin:clipGoal,jaw:clipGoal,under:clipGoal,bridge:clipGoal,lit:clipGoal,lip:[150,40,40]}
  const best=await tone.skinPasses(g,read,{...look,skin:'#c8b4a0',lipColor:'#b40a0a',lipTint:65},false)
  assert.equal(best.look.skin,'#f4c3a9')
  assert.equal(best.look.lipColor,'#7d0000')
  assert.equal(best.look.lipTint,65)
  assert.equal(+best.error.toFixed(5),2.39404)
})

test('a pin found after the best pass rescores that pass: the returned error is at the returned reach',async()=>{
  // Red renders at .85 of the control (216.75 at #ff); start #c8b4a0. Scratch model: with the best
  // rescored the loop ends on #ffb19b (render 217/177/155, error 1.38384 at 217/231); with the
  // stale error kept it ends on #fdb19b, error 2.05051.
  const read=l=>{const c=[1,3,5].map(i=>parseInt(l.skin.slice(i,i+2),16)),r=[Math.round(c[0]*.85),c[1],c[2]]
    return {cheek:r,chin:r,jaw:r,under:r,bridge:r,lit:r}}
  const g={cheek:clipGoal,chin:clipGoal,jaw:clipGoal,under:clipGoal,bridge:clipGoal,lit:clipGoal}
  const best=await tone.skinPasses(g,read,{...look,lipMap:true,skin:'#c8b4a0'},true)
  assert.equal(best.look.skin,'#ffb19b')
  assert.equal(+best.scale.skin.toFixed(5),.93939)
  assert.equal(+best.error.toFixed(5),1.38384)
})

// Under-eye redness. CIELAB a* of the zone colours, from a separate scratch
// conversion (numpy, not src/math/cielab.js): photo under [150,104,84] 15.88947,
// render under [176,124,112] 18.63196, [132,110,84] 4.66866, [230,90,90] 54.31954.
test('under-eye redness closes on the under-eye zone a*: a redder render lowers it, a less red one raises it',()=>{
  assert.equal(tone.EYE_RED_PER_A,11)
  // 11 x (15.88947 - 18.63196) = -30.17; a look without the field starts at 0.
  assert.equal(refineSkin(look,goal,render(),1).skinEyeRed,-30)
  // Later passes step at .55: -16.59 -> -17; from -20 at full gain: -50.17 -> -50.
  assert.equal(refineSkin(look,goal,render(),.55).skinEyeRed,-17)
  assert.equal(refineSkin({...look,skinEyeRed:-20},goal,render(),1).skinEyeRed,-50)
  // A render less red than the photo: 11 x .55 x 11.22081 = 67.88 -> 68.
  assert.equal(refineSkin(look,goal,render({under:[132,110,84]}),.55).skinEyeRed,68)
  // Matched: the value is kept, not reset.
  assert.equal(refineSkin({...look,skinEyeRed:37},goal,render({under:goal.under}),1).skinEyeRed,37)
})

test('under-eye redness stays within -100..100',()=>{
  // 11 x 11.22081 = +123.4 and 11 x (15.88947 - 54.31954) = -422.7.
  assert.equal(refineSkin(look,goal,render({under:[132,110,84]}),1).skinEyeRed,100)
  assert.equal(refineSkin(look,goal,render({under:[230,90,90]}),1).skinEyeRed,-100)
})

// Lower-lid redness: the same CIELAB a* values as above, on the lid-rim zone.
test('lower-lid redness closes on the lid-rim zone a*, and is left alone when either side has no rim reading',()=>{
  assert.equal(tone.LID_RED_PER_A,13)
  assert.equal(tone.LID_RIM_OFFSET,1.14)
  const rim={rim:[176,124,112]},g={...goal,rim:[150,104,84]}
  // 13 x (15.88947 - 18.63196 + 1.14) = -20.83 -> -21; at .55: -11.46 -> -11.
  assert.equal(refineSkin(look,g,render(rim),1).skinLidRed,-21)
  assert.equal(refineSkin(look,g,render(rim),.55).skinLidRed,-11)
  // From 30: 30 - 20.83 = 9.17 -> 9. The under-eye term reads the under zone, not the rim.
  const next=refineSkin({...look,skinLidRed:30},g,render(rim),1)
  assert.deepEqual([next.skinLidRed,next.skinEyeRed],[9,-30])
  // Equal rims: the offset alone, 13 x 1.14 = 14.82 -> 15.
  assert.equal(refineSkin(look,g,render({rim:[150,104,84]}),1).skinLidRed,15)
  // One pass steps at most 25 either way: 13 x (15.88947 - 54.31954 + 1.14) =
  // -484.8 -> -25; a less red render, 13 x (15.88947 - 4.66866 + 1.14) =
  // +160.7 -> +25 (and +25 at .55 gain: 88.4 is still over the cap).
  assert.equal(tone.LID_STEP_MAX,25)
  assert.equal(refineSkin(look,g,render({rim:[230,90,90]}),1).skinLidRed,-25)
  assert.equal(refineSkin(look,g,render({rim:[132,110,84]}),1).skinLidRed,25)
  assert.equal(refineSkin(look,g,render({rim:[132,110,84]}),.55).skinLidRed,25)
  assert.equal(refineSkin({...look,skinLidRed:-40},g,render({rim:[230,90,90]}),1).skinLidRed,-65)
  // The total still stops at -100: -90 - 25 -> -100, and +90 + 25 -> +100.
  assert.equal(refineSkin({...look,skinLidRed:-90},g,render({rim:[230,90,90]}),1).skinLidRed,-100)
  assert.equal(refineSkin({...look,skinLidRed:90},g,render({rim:[132,110,84]}),1).skinLidRed,100)
  // No rim reading on the render, or on the photo: the user's value stays.
  assert.equal(refineSkin({...look,skinLidRed:30},g,render(),1).skinLidRed,30)
  assert.equal(refineSkin({...look,skinLidRed:30},goal,render(rim),1).skinLidRed,30)
  assert.equal('skinLidRed' in refineSkin(look,goal,render(),1),false)
})

test('the lid-rim zone: every texel of the band below the lower lid line, both sides; none under 24 texels',async()=>{
  const {measure,location,rimZone}=await import('../../src/app/appearance/transfer.js')
  const {lowerMargin,LID_RIM}=await import('../../src/portrait/periocular.js')
  const {mapSize:N}=await import('../../src/skin/face-map.js')
  assert.deepEqual(LID_RIM,{below:.5,width:1.6,from:25,to:42})
  // The lid line by hand: 2.39 at x 34; at 25, 2.39 + 81 x .019 - .34 x (1 - .19825) = 3.65641.
  assert.equal(lowerMargin(34),2.39)
  assert.equal(+lowerMargin(25).toFixed(5),3.65641)
  // The band (|x| 25..42, y within lid line - .5 +/- 1.6) [200,120,110]; the
  // lid above it and the skin below it [150,110,90] (lid line ± 5 mm), the
  // rest unpainted skin [140,100,80]. A zone wider, lower or higher than the
  // band takes in the other colours.
  const band=(x,y)=>Math.abs(x)>=25&&Math.abs(x)<=42&&Math.abs(lowerMargin(Math.abs(x))-y-.5)<=1.6
  const near=(x,y)=>Math.abs(x)>=20&&Math.abs(x)<=47&&Math.abs(lowerMargin(Math.abs(x))-y)<=5
  const atlas=Array.from({length:N*N},(_,i)=>{const [x,y]=location(i);return band(x,y)?[200,120,110]:near(x,y)?[150,110,90]:[140,100,80]})
  assert.deepEqual(rimZone(atlas),[200,120,110])
  assert.deepEqual(measure(atlas).rim,[200,120,110])
  // Where the zone sits: each texel carries d = lid line - y (mm), |d - .5| and
  // |x|. The band is d in .5 +/- 1.6, so the medians are d .5, |d - .5| .8
  // (half the half-width) and |x| 33.5 (25..42).
  const where=rimZone(Array.from({length:N*N},(_,i)=>{const [x,y]=location(i),d=lowerMargin(Math.abs(x))-y;return [d,Math.abs(d-.5),Math.abs(x)]}))
  assert.ok(Math.abs(where[0]-.5)<.1,'centre '+where[0])
  assert.ok(Math.abs(where[1]-.8)<.1,'spread '+where[1])
  assert.ok(Math.abs(where[2]-33.5)<.5,'lateral '+where[2])
  // Only a sliver of the band in the atlas: no reading, and no key.
  const sliver=atlas.map((c,i)=>{const [x,y]=location(i);return x>25&&x<26&&y<5&&y>-1||!(Math.abs(x)>=24&&Math.abs(x)<=43&&y>-3&&y<8)?c:undefined})
  const n=sliver.filter((c,i)=>{if(!c)return false;const [x,y]=location(i);return Math.abs(x)>=25&&Math.abs(x)<=42&&Math.abs(lowerMargin(Math.abs(x))-y-.5)<=1.6}).length
  assert.ok(n>0&&n<24,'fixture: 1-23 band texels, got '+n)
  assert.equal(rimZone(sliver),null)
  assert.equal('rim' in measure(sliver),false)
})

// The shader's lower lid line and the fit's are built from one coefficient
// set (periocular.js LOWER_MARGIN). Evaluate the generated GLSL function as
// JavaScript (GLSL smoothstep, float -> let) and compare with lowerMargin():
// a coefficient edited on either side alone fails here.
test('the GLSL lowerMargin evaluates to the JS lowerMargin at every x the lid uses',async()=>{
  const {lidGLSL,lowerMargin,LOWER_MARGIN}=await import('../../src/portrait/periocular.js')
  assert.deepEqual(LOWER_MARGIN,{centre:34,height:2.39,curve:.019,outerCurve:.002,outerFrom:35,outerTo:43,inner:.34,innerFrom:23,innerTo:30})
  const head='float lowerMargin(float x){',start=lidGLSL.indexOf(head)
  assert.ok(start>=0,'lidGLSL defines lowerMargin')
  const body=lidGLSL.slice(start+head.length,lidGLSL.indexOf('\n}',start))
  const smoothstep=(a,b,x)=>{const t=Math.min(1,Math.max(0,(x-a)/(b-a)));return t*t*(3-2*t)}
  const glsl=new Function('x','smoothstep',body.replace(/\bfloat\b/g,'let'))
  for(const x of [18,20,23,25,27.5,30,33,34,35,38.5,41,43,46,49])
    assert.equal(+glsl(x,smoothstep).toFixed(12),+lowerMargin(x).toFixed(12),'x '+x)
  // And both are the curve as drawn: 2.39 at the centre, 3.65641 at 25.
  assert.equal(+glsl(25,smoothstep).toFixed(5),3.65641)
  assert.equal(glsl(34,smoothstep),2.39)
})

// The loss scores the lid rim (weight 2), so the best-pass choice and
// fitOutcome see a rim that got worse; no rim reading on either side: skipped.
test('the skin loss scores the lid-rim zone at weight 2, and skips it without a reading',()=>{
  assert.equal(tone.LOSS_WEIGHTS.rim,2)
  const g={cheek:[100,100,100],rim:[150,104,84]}
  // Only the rim differs, by 10 in red: 2 x 10 / (3 x 3 + 3 x 2) = 20 / 15.
  assert.equal(tone.skinLoss(g,{cheek:[100,100,100],rim:[160,104,84]},false),20/15)
  // A render without a rim reading, or a photo without one: the rim is left out.
  assert.equal(tone.skinLoss(g,{cheek:[100,100,100]},false),0)
  assert.equal(tone.skinLoss({cheek:[100,100,100]},{cheek:[100,100,100],rim:[160,104,84]},false),0)
  // The reach scales the rim like the other skin zones: 2 x |150 x .9 - 135| ... = 0 when the render is the scaled photo.
  assert.equal(tone.skinLoss({cheek:[100,100,100],rim:[150,110,90]},{cheek:[90,90,90],rim:[135,99,81]},false,{skin:.9}),0)
})
