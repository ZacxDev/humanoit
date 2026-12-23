// The mouth-state step: mouth appearance read from pixels (one row of teeth,
// two rows, a closed mouth), the states it renders, and the chooser that keeps
// the detected expression unless a state's render looks more like the photo.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mouthAppearance,mouthCandidates,chooseMouthState,mouthGeometry,stateScore,refinements,mouthDistance,photoReadsAsBite} from '../../src/app/match-image/mouth-state.js'

// A synthetic 200x200 mouth (fixtures/mouth-scene.mjs): corners (50,100) and
// (150,100), outer lip from y 80 (point 0) to y 124 (point 17). Bands of
// colour by pixel row; a stand-in parser returns the class of the nearest of
// four colours, so these tests cover the sampling and profiles, not the
// network (mouth-parser tests).
import {SKIN,LIP,TEETH,DARK,parse,scene} from './fixtures/mouth-scene.mjs'
const rows=a=>a.map(v=>v>=.5?1:0)
const read=s=>mouthAppearance(s.pixels,s.points,parse,128)
// Rows are 4.4 px tall from y 75.6 (t -0.1 .. 1.1 of the 80..124 lip height):
// row r spans 75.6+4.4r .. 80+4.4r.

test('appearance: a closed mouth is all lips, with no teeth or cavity',()=>{
  const a=read(scene([]))
  assert.deepEqual(rows(a.teeth),[0,0,0,0,0,0,0,0,0,0,0,0])
  assert.deepEqual(rows(a.cavity),[0,0,0,0,0,0,0,0,0,0,0,0])
  // Rows 1..10 (y 80..124) are inside the outer lip contour, which counts as
  // lips where the parser marks neither lips nor teeth.
  assert.deepEqual(rows(a.lips),[0,1,1,1,1,1,1,1,1,1,1,0])
})

test('appearance: one row of upper teeth over a full lower lip, a bite, and two rows differ',()=>{
  // Upper row only: teeth y 86..100, lower lip from 100 down to 124.
  const upper=read(scene([[86,100,TEETH]],{inner:[86,100]}))
  // Bite: the same teeth reach y 108 over a lower lip tucked under them.
  const bite=read(scene([[86,108,TEETH]],{inner:[86,100]}))
  // Two rows: teeth y 86..112, lower lip 112..124.
  const two=read(scene([[86,100,TEETH],[100,112,TEETH]],{inner:[86,112]}))
  assert.deepEqual(rows(upper.teeth),[0,0,1,1,1,1,0,0,0,0,0,0])
  // Each row has 3 sub-rows: a band ending at 108 fills 1 of row 7's
  // (107.1, 108.5, 110.0), one ending at 112 fills 1 of row 8's.
  assert.deepEqual(rows(bite.teeth),[0,0,1,1,1,1,1,0,0,0,0,0])
  assert.deepEqual(rows(two.teeth),[0,0,1,1,1,1,1,1,0,0,0,0])
  // Lower lip left below the teeth: from row 6 for the upper row, row 7 for
  // the bite.
  assert.deepEqual(rows(upper.lips).slice(6),[1,1,1,1,1,0])
  assert.deepEqual(rows(bite.lips).slice(6),[0,1,1,1,1,0])
  assert.ok(upper.lowerLip>bite.lowerLip&&bite.lowerLip>two.lowerLip,`${upper.lowerLip} ${bite.lowerLip} ${two.lowerLip}`)
})

test('appearance: a bite hides the lower lip under the teeth; an upper-teeth smile leaves it showing',()=>{
  // Upper lip y 80..86 above the teeth in the middle column (6 px).
  // Upper row: lower lip 100..124 below the teeth there, 24 px = 4 upper-lip
  // heights; the side columns, where the lip edges curve in, read more, and
  // the median over the 27 columns is 5.6.
  const upper=read(scene([[86,100,TEETH]],{inner:[86,100]}))
  // Bite: the teeth reach y 118, only 6 px of lower lip below them: 1.
  const bite=read(scene([[86,118,TEETH]],{inner:[86,100]}))
  const closed=read(scene([]))
  assert.deepEqual([upper.teethCols,upper.lowerLipRatio],[27,5.6])
  assert.deepEqual([bite.teethCols,bite.lowerLipRatio],[27,1])
  assert.deepEqual([closed.teethCols,closed.lowerLipRatio],[0,null])
})

test('appearance: the opening is the inner-lip gap over the corner span',()=>{
  // Inner lips at y 86 and 100 in the middle (points 13, 14), corners 100 px apart: .14.
  assert.equal(read(scene([[86,100,TEETH]],{inner:[86,100]})).opening,.14)
  assert.equal(read(scene([[86,100,TEETH]],{inner:[93,100]})).opening,.07)
  assert.equal(read(scene([])).opening,0)
})

test('photo read: a bite needs the shape and lips apart by .0036 to .2113 corner spans',()=>{
  const at=(opening,lowerLipRatio=1,teethCols=20)=>photoReadsAsBite({teethCols,lowerLipRatio,opening})
  assert.deepEqual([.0035,.0036,.1,.2113,.2114].map(o=>at(o)),[false,true,true,true,false])
  // The shape still decides: a full lower lip, or no teeth, is no bite at any opening.
  assert.deepEqual([at(.1,1.49),at(.1,1.48),at(.1,1,0),at(.1,null)],[false,true,false,false])
  assert.equal(photoReadsAsBite(null),false)
})

test('appearance: dark inner mouth counts as cavity only inside the inner-lip contour',()=>{
  const open=read(scene([[86,95,TEETH],[95,104,DARK],[104,112,TEETH]],{inner:[86,112]}))
  assert.deepEqual(rows(open.cavity),[0,0,0,0,1,1,1,0,0,0,0,0])
  assert.deepEqual(rows(open.teeth),[0,0,1,1,0,0,0,1,0,0,0,0])
  // The same dark band with the inner contour closed (a seam at 100): not cavity.
  const seam=read(scene([[95,104,DARK]],{inner:[100,100]}))
  assert.equal(Math.max(...seam.cavity),0)
})

test('appearance: inside the inner contour, brightness against the parser anchors decides what it missed',()=>{
  // Dim teeth (luma ~180) the parser calls lips: brighter than the lips by far
  // more than LIGHT, with no teeth anchor: teeth.
  const DIM=[196,184,150]
  const dimParse=(rgba,size)=>parse(rgba,size).map(k=>k===7?6:k)
  const dim=scene([[86,100,DIM]],{inner:[86,100]})
  const a=mouthAppearance(dim.pixels,dim.points,(r,n)=>dimParse(r,n),128)
  // Row 2 (y 84.4..88.8) is mostly outside the inner contour, which curves
  // down toward the corners: there the missed teeth stay lips.
  assert.deepEqual(rows(a.teeth),[0,0,0,1,1,1,0,0,0,0,0,0])
  // Teeth only 15 luma brighter than the lips, which the parser
  // marks in the middle columns only: the rest are brighter than halfway to
  // that teeth anchor, so they are teeth too.
  const FAINT=[190,98,106]
  const faint=scene([[86,100,FAINT]],{inner:[86,100]})
  const middle=(rgba,size)=>{const c=parse(rgba,size);for(let j=0;j<size;j++)for(let i=0;i<size;i++){const k=j*size+i;if(c[k]!==1&&Math.abs(i-size/2)<4&&rgba[4*k]===190)c[k]=7}return c}
  const f=mouthAppearance(faint.pixels,faint.points,middle,128)
  assert.deepEqual(rows(f.teeth),[0,0,0,1,1,1,0,0,0,0,0,0])
  // Dark lips the parser misses altogether (all background), apart at the
  // inner contour with nothing but more lip inside: lips, not cavity.
  const darkLip=[70,48,46]
  const missed=(rgba,size)=>new Uint8Array(size*size)
  const d=scene([[80,124,darkLip]],{inner:[96,104]})
  const b=mouthAppearance(d.pixels,d.points,missed,128)
  assert.equal(Math.max(...b.cavity),0)
  assert.equal(Math.max(...b.teeth),0)
})

test('appearance: no pixels, no parser or missing lip points read as nothing',()=>{
  const {pixels,points}=scene([])
  assert.equal(mouthAppearance(null,points,parse),null)
  assert.equal(mouthAppearance(pixels,points,null),null)
  const missing=[...points];delete missing[17]
  assert.equal(mouthAppearance(pixels,missing,parse),null)
})

test('candidates: the states change only the lip-parting channels and keep the smile',()=>{
  // MediaPipe on a lower-lip bite (eval row "attraction").
  assert.deepEqual(mouthCandidates({smile:.17,stretch:.37,upperLip:.25,browInner:.2}),[
    {name:'baseline',expression:{smile:.17,stretch:.37,upperLip:.25,browInner:.2},raw:{}},
    {name:'closed',expression:{smile:.17,browInner:.2},raw:{}},
    {name:'upper',expression:{smile:.17,browInner:.2,upperLip:.4},raw:{}},
    {name:'bite',expression:{smile:.17,browInner:.2,upperLip:.5},raw:{mouthLowerLipBiteL:1,mouthLowerLipBiteR:1}},
    {name:'open',expression:{smile:.17,stretch:.37,upperLip:.25,browInner:.2,jawOpen:.3,lowerLip:.3},raw:{}}])
  // Nothing parts the lips: no separate closed state.
  assert.deepEqual(mouthCandidates({smile:.5}).map(c=>c.name),['baseline','upper','bite','open'])
  assert.deepEqual(refinements(mouthCandidates({smile:.5})[2]).map(c=>[c.name,c.expression.upperLip]),[['bite-',.35],['bite+',.65],['biteL',.5],['biteR',.5]])
  assert.deepEqual(refinements(mouthCandidates({smile:.5})[3]).map(c=>[c.name,c.expression.jawOpen]),[['open-',.15],['open+',.45]])
})

// A profile with teeth in `teeth` rows and cavity in `cavity` rows.
const prof=(teeth=[],cavity=[])=>({teeth:Array.from({length:12},(_,i)=>teeth.includes(i)?1:0),lips:Array(12).fill(0),cavity:Array.from({length:12},(_,i)=>cavity.includes(i)?1:0)})
const geometry={curve:.05,eye:.3,span:.7}
const biteSteps=['bite-','bite+','biteL','biteR']

// The bite shape: teeth in `cols` columns, lower lip below them `ratio` upper-lip heights (bite below 1.4835).
const shaped=(p,ratio,cols=20,opening=.14)=>({...p,touching:1,teethCols:cols,lowerLipRatio:ratio,opening})

test('chooser: a photo that reads as a bite offers the bite, taken when it wins on the score, refined among bite reads',async()=>{
  const photo=shaped(prof([2,3,4,5,6]),1)
  // bite is nearest (0); bite+ would be nearer than bite- but lacks contact.
  const reads={baseline:prof([2,3,4]),closed:prof(),upper:prof([2,3,4]),open:prof([2,3,4,5,6,7,8]),
    bite:shaped(prof([2,3,4,5,6]),1.2),'bite-':shaped(prof([2,3,4,5,6]),1.48),'bite+':shaped(prof([2,3,4,5,6]),1.49)}
  reads['bite-'].teeth[6]=.5;reads['bite+'].teeth[6]=1
  reads.bite.teeth[7]=.75
  reads['bite+'].touching=0
  const seen=[]
  const r=await chooseMouthState(photo,{smile:.17,stretch:.37,upperLip:.25},async c=>{seen.push(c.name);return {appearance:reads[c.name],geometry}})
  assert.deepEqual(seen,['baseline','closed','upper','bite','open',...biteSteps])
  assert.equal(r.name,'bite-')
  assert.deepEqual(r.raw,{mouthLowerLipBiteL:1,mouthLowerLipBiteR:1})
  assert.deepEqual(r.expression,{smile:.17,upperLip:.35})
  assert.equal(r.before,.1667);assert.equal(r.after,.0417)
})

test('chooser: a bite render that reads as a bite is not forced when it does not beat the baseline',async()=>{
  // Round 4 took this bite for its shape alone; the row profiles prefer the baseline (distance 0).
  const photo=shaped(prof([2,3,4]),1)
  const reads={baseline:prof([2,3,4]),closed:prof(),upper:prof([2,3,4]),open:prof([2,3,4]),
    bite:shaped(prof([2,3,4,5,6]),1.2),'bite-':shaped(prof([2,3,4,5]),1.48),'bite+':shaped(prof([2,3,4]),1.49)}
  const seen=[]
  const r=await chooseMouthState(photo,{smile:.17,stretch:.37,upperLip:.25},async c=>{seen.push(c.name);return {appearance:reads[c.name],geometry}})
  assert.deepEqual(seen,['baseline','closed','upper','bite','open',...biteSteps])
  assert.equal(r.kept,'baseline')
  assert.equal(r.name,undefined)
  // A .0417 gain on .0833 clears the relative bite margin.
  const near=shaped(prof([2,3,4,5,6]),1),nearReads={baseline:prof([2,3,4,5]),closed:prof(),upper:prof([2,3]),open:prof([2,3,4,5,6,7,8,9]),
    bite:shaped(prof([2,3,4,5,6]),1.2)}
  nearReads.bite.teeth[6]=.5
  assert.equal((await chooseMouthState(near,{smile:.4,upperLip:.2},async c=>({appearance:nearReads[c.name],geometry}))).kept,'bite')
  // An upper-teeth render nearer than the bite render wins, though the photo and the bite render read as bites.
  const upper=await chooseMouthState(photo,{smile:.17,stretch:.37,upperLip:.25},async c=>({appearance:{baseline:prof([2,3,4,5,6,7]),
    closed:prof(),upper:prof([2,3,4]),bite:shaped(prof([2,3,4,5]),1.2),open:prof([2,3,4,5,6,7,8]),'upper-':prof([2]),'upper+':prof([2,3,4,5])}[c.name],geometry}))
  assert.equal(upper.name,'upper')
})

test('chooser: a bite render that does not read as a bite falls back to the other states',async()=>{
  // The bite matches the profile but has no projected contact.
  const photo=shaped(prof([2,3,4]),1)
  const reads={baseline:prof([2,3,4,5,6,7]),closed:prof(),upper:prof([2,3]),open:prof([2,3,4,5,6,7],[8]),
    bite:{...shaped(prof([2,3,4]),2),touching:0},'upper-':prof([2]),'upper+':prof([2,3,4,5])}
  const seen=[]
  const r=await chooseMouthState(photo,{smile:.17,stretch:.37,upperLip:.25},async c=>{seen.push(c.name);return {appearance:reads[c.name],geometry}})
  assert.deepEqual(seen,['baseline','closed','upper','bite','open','upper-','upper+',...biteSteps,'biteLight'])
  assert.equal(r.name,'upper')
})

test('chooser: skip all bite probes without sufficient photo evidence',async()=>{
  // Teeth over a full lower lip (2 upper-lip heights): the bite render matches the profile exactly.
  // Also the bite shape with the lips nearly closed (.003) or wide open (.25).
  for(const photo of [shaped(prof([2,3,4]),2),prof([2,3,4]),shaped(prof([2,3,4]),1,0),shaped(prof([2,3,4]),1,20,.003),shaped(prof([2,3,4]),1,20,.25)]){
    const reads={baseline:prof([2,3,4,5,6,7]),closed:prof(),upper:prof([2,3]),bite:shaped(prof([2,3,4]),1),open:prof([2,3,4,5,6,7],[8]),
      'upper-':prof([2]),'upper+':prof([2,3,4,5])}
    const seen=[]
    const r=await chooseMouthState(photo,{smile:.17,stretch:.37,upperLip:.25},async c=>{seen.push(c.name);return {appearance:reads[c.name],geometry}})
    assert.deepEqual(seen,['baseline','closed','upper','open','upper-','upper+'])
    assert.equal(r.name,'upper')
  }
})

test('chooser: the baseline stays when no state beats it',async()=>{
  const photo=prof([2,3,4])
  // upper ties the baseline (one row off each); the rest are further away.
  const reads={baseline:prof([2,3,4,5]),closed:prof(),upper:prof([3,4]),bite:prof([3,4,5,6]),open:prof([2,3,4,5,6])}
  const r=await chooseMouthState(photo,{smile:.4,upperLip:.2},async c=>({appearance:reads[c.name],geometry}))
  assert.equal(r.kept,'baseline')
  assert.equal(r.name,undefined)
  assert.equal(r.before,.0833)
})

test('distance: teeth rows, plus lip rows (weight 1) and cavity rows (weight .5)',()=>{
  const row=(...on)=>Array.from({length:12},(_,i)=>on.includes(i)?1:0)
  const a={teeth:row(3),lips:row(6,7),cavity:row()},b={teeth:row(),lips:row(),cavity:row(4,5)}
  // (1 teeth + 2 lips + .5 x 2 cavity) / 12 rows; cavity at weight 0 drops 1/12.
  assert.equal(mouthDistance(a,b),.3333)
  assert.equal(mouthDistance(a,b,{cavity:0}),.25)
  assert.equal(mouthDistance(a,b,{lip:0,cavity:0}),.0833)
})

test('chooser: a state nearer than the baseline by less than KEEP_MARGIN (.05) is not taken',async()=>{
  // upper reads .5 of a row where the baseline reads 1: nearer by .5/12 = .0417 (taken under .025).
  const photo=prof([2,3,4]),reads={baseline:prof([2,3,4,5]),closed:prof(),upper:prof([2,3,4]),bite:prof([5,6,7]),open:prof([2,3,4,5,6,7])}
  reads.upper.teeth[5]=.5
  const r=await chooseMouthState(photo,{smile:.4,upperLip:.2},async c=>({appearance:reads[c.name],geometry}))
  assert.equal(r.kept,'baseline')
})

test('chooser: a state that moves the smile curvature or the eyes pays for it; the corner span does not',async()=>{
  const photo=prof()
  const reads={baseline:prof([3,4]),closed:prof(),upper:prof([3,4,5]),bite:prof([2,3,4]),open:prof([3,4,5])}
  // The closed render matches the photo, but opens the eyes by 60 %: 0 + .5 x .6 > 2/12 - .05.
  const eyes=await chooseMouthState(photo,{smile:.4,jawOpen:.2},async c=>({appearance:reads[c.name],
    geometry:c.name==='closed'?{...geometry,eye:.48}:geometry}))
  assert.equal(eyes.kept,'baseline')
  assert.equal(stateScore(photo,{appearance:reads.closed,geometry:{...geometry,eye:.48}},{geometry}),.3)
  // Curvature: .05 -> .25 costs .5 x .2.
  assert.equal(stateScore(photo,{appearance:reads.closed,geometry:{...geometry,curve:.25}},{geometry}),.1)
  // The same render narrowing the corner span by 20 % instead is chosen: the width step refits the span.
  const span=await chooseMouthState(photo,{smile:.4,jawOpen:.2},async c=>({appearance:reads[c.name],
    geometry:c.name==='closed'?{...geometry,span:.56}:geometry}))
  assert.equal(span.name,'closed')
  assert.deepEqual(span.expression,{smile:.4})
})

test('chooser: a baseline the detector cannot read keeps the expression',async()=>{
  assert.equal(await chooseMouthState(prof(),{smile:.4},async()=>null),null)
  assert.equal(await chooseMouthState(null,{smile:.4},async()=>assert.fail('measured without a photo target')),null)
})

test('geometry: curvature, eye opening and span from detector points',()=>{
  const p=[]
  const put=(i,x,y)=>{p[i]={x,y}}
  put(61,-.1,.02);put(291,.1,.02);put(13,0,0);put(14,0,-.02)
  put(33,-.2,.2);put(263,.2,.2);put(133,-.1,.2);put(362,.1,.2)
  put(159,-.15,.21);put(145,-.15,.19);put(386,.15,.21);put(374,.15,.19)
  assert.deepEqual(mouthGeometry(p),{curve:.15,eye:.2,span:.5})
  delete p[159]
  assert.equal(mouthGeometry(p),null)
})

// Sparse synthetic class maps, column-major like biteShape. A digit is a
// parser class, not a brightness or a row occupancy.
const mapped=(...cells)=>{
  const grid=Array.from({length:27},()=>Array(60).fill('1'))
  for(const [x,y,k] of cells)grid[x][y]=String(k)
  return {...prof(),grid:grid.map(col=>col.join(''))}
}
const spatial=(a,b)=>stateScore(a,{appearance:b,geometry},{geometry})

test('spatial: sample the actual 27 by 60 classified grid, including tooth-free columns',()=>{
  const a=read(scene([[86,100,TEETH]],{inner:[86,100]}))
  assert.equal(a.grid.length,27)
  assert.equal(a.grid[13].length,60)
  assert.equal(a.grid[13][7],'6')
  assert.equal(a.grid[13][16],'7')
  assert.equal(a.grid[13][40],'6')
  assert.equal(read(scene([])).grid[13][16],'6')
})

test('spatial: one common cell of translation with no clipping or wraparound',()=>{
  const a=mapped([0,0,7],[0,1,6])
  assert.equal(spatial(a,mapped([1,1,7],[1,2,6])),0)
  assert.equal(spatial(a,mapped([2,0,7],[2,1,6])),1)
  assert.equal(spatial(a,mapped([26,0,7],[26,1,6])),1)
  assert.equal(spatial(a,mapped([0,2,7],[0,3,6])),.5042)
  const extra=mapped([1,1,7],[1,2,6],[0,0,7])
  // Tooth IoU 1/2, lip IoU 1, one of two columns unmatched.
  assert.equal(spatial(a,extra),.375)
  assert.equal(spatial(extra,a),.375)
})

test('spatial: omit jointly absent classes and compare contact within columns',()=>{
  assert.equal(spatial(mapped(),mapped()),0)
  assert.equal(spatial(mapped([1,1,6]),mapped()),.5)
  assert.equal(spatial(mapped([1,1,7]),mapped()),1)
  const touch=mapped([5,10,7],[5,11,6])
  // The edge can match but a six-cell gap costs 6/60 in clearance.
  assert.equal(spatial(touch,mapped([5,10,7],[5,17,6])),.275)
  assert.equal(spatial(touch,mapped([5,10,7],[6,11,6])),.5)
  assert.equal(spatial(touch,mapped([5,10,7])),.5)
  assert.equal(spatial(touch,prof()),null)
})

test('chooser: identical row shares cannot hide a tooth/lip column swap',async()=>{
  const photo=shaped(mapped([3,20,7],[3,21,6],[18,20,6],[18,21,7]),1)
  const wrong=mapped([3,20,6],[3,21,7],[18,20,7],[18,21,6])
  assert.equal(mouthDistance(photo,wrong),0)
  const pick=await chooseMouthState(photo,{stretch:.2},async c=>({
    appearance:c.name==='bite'?photo:wrong,geometry
  }))
  assert.equal(pick.kept,'bite')
  assert.equal(pick.after,0)
})

test('spatial: lowest tooth and first lip below it determine clearance',async()=>{
  // Common teeth, three shared lip samples. Moving
  // just the first lower-lip sample by 3 changes IoU to 3/5 and gap by 3.
  const col=y=>mapped([4,2,6],[4,3,7],[4,4,6],[4,8,7],[4,y,6],[4,20,6])
  assert.equal(spatial(col(9),col(12)),.1125)
  assert.equal(spatial(mapped([0,0,7]),mapped([0,2,7])),.5042)
  assert.equal(spatial(mapped([0,0,7]),mapped([0,0,7],[1,0,7])),.5)
  assert.equal(await chooseMouthState(col(9),{},async()=>({appearance:prof(),geometry})),null)
})

test('geometry charges worsening per feature and normalizes eye error by the photo',()=>{
  const target={...mapped(),geometry:{eye:.2,curve:.1}}
  const base={geometry:{eye:.1,curve:.04}}
  const score=(eye,curve)=>stateScore(target,{appearance:mapped(),geometry:{eye,curve}},base)
  assert.equal(score(.2,.1),0)
  assert.equal(score(.08,.1),.05)
  assert.equal(score(.2,0),.02)
  assert.equal(score(.08,0),.07)
  assert.equal(score(.34,.18),.11)
})

test('eligible search probes both sides before rejecting a losing canonical bite',async()=>{
  const photo=shaped(mapped([4,8,7],[4,9,6]),1,1,.2)
  const seen=[]
  const pick=await chooseMouthState(photo,{smile:.4,blinkL:.35,stretch:.2},async c=>{
    if(c.name.startsWith('bite'))seen.push([c.name,c.expression.upperLip,c.raw.mouthLowerLipBiteL,c.raw.mouthLowerLipBiteR])
    const appearance=c.name==='biteR'?shaped(photo,1):mapped()
    return {geometry,appearance}
  })
  assert.deepEqual(seen,[['bite',.5,1,1],['bite-',.35,1,1],['bite+',.65,1,1],
    ['biteL',.5,1,0],['biteR',.5,0,1]])
  assert.equal(pick.name,'biteR')
  assert.deepEqual(pick.expression,{smile:.4,blinkL:.35,upperLip:.5})
  assert.deepEqual(pick.raw,{mouthLowerLipBiteL:0,mouthLowerLipBiteR:1})
})

test('a bite needs a strict five percent gain even when the absolute score is small',async()=>{
  const photo=shaped(prof(),1)
  const check=curve=>chooseMouthState(photo,{},async c=>c.name==='bite'
    ?{appearance:photo,geometry:{...geometry,curve}}
    :{appearance:{...photo,teeth:Array(12).fill(.1)},geometry})
  assert.equal((await check(.24)).kept,'baseline')
  assert.equal((await check(.2398)).kept,'bite')
})

test('wide openings need low cavity, moderate bites do not',async()=>{
  const offers=async(opening,cavityArea)=>{
    const seen=[]
    await chooseMouthState({...shaped(prof([3]),1,20,opening),cavityArea},{},async c=>{
      if(c.name.startsWith('bite'))seen.push(c.name)
      return {appearance:prof([3]),geometry}
    })
    return seen
  }
  const all=['bite','bite-','bite+','biteL','biteR']
  assert.deepEqual(await offers(.2113,.15),all)
  assert.deepEqual(await offers(.2114,.051),[])
  assert.deepEqual(await offers(.28,.05),all)
  assert.deepEqual(await offers(.28,undefined),[])
  assert.deepEqual(await offers(.0035,0),[])
  assert.deepEqual(await offers(.0036,0),all)
})

test('a light bite can preserve the detected lift, jaw and stretch on a close baseline',async()=>{
  const expression={upperLip:.68,jawOpen:.1,stretch:.2,smile:.9}
  const target=shaped(prof([3]),1)
  const pick=await chooseMouthState(target,expression,async c=>({
    appearance:c.name==='bitePose'?target:shaped(prof([3,4]),1.4),geometry
  }))
  assert.equal(pick.name,'bitePose')
  assert.deepEqual(pick.expression,expression)
  assert.deepEqual(pick.raw,{mouthLowerLipBiteL:.5,mouthLowerLipBiteR:.5})
})

test('interpolate only a close eligible unilateral runner-up with the winning upper lift',async()=>{
  const target=shaped(prof([3]),1)
  const run=async sideCost=>{
    const seen=[]
    const pick=await chooseMouthState(target,{smile:.4},async c=>{
      seen.push(c)
      const a=shaped(prof([3]),1)
      if(c.name==='biteR')a.touching=0
      a.teeth[4]=({'upper+':.12,upper:.6,biteL:sideCost,biteR:0,biteBlend:0})[c.name]??1
      if(c.name==='baseline')a.teeth[5]=1
      return {appearance:a,geometry}
    })
    const light=seen.find(c=>c.name==='biteLight')
    assert.deepEqual(light.expression,{smile:.4,upperLip:.35})
    assert.deepEqual(light.raw,{mouthLowerLipBiteL:.5,mouthLowerLipBiteR:.5})
    return pick
  }
  const r=await run(.6)
  assert.equal(r.name,'biteBlend')
  assert.deepEqual(r.expression,{smile:.4,upperLip:.53})
  assert.deepEqual(r.raw,{mouthLowerLipBiteL:.5,mouthLowerLipBiteR:0})
  assert.equal((await run(.9)).name,'upper+')
})

test('do not add pressure to a fallback baseline when open was closer',async()=>{
  const photo={...shaped(prof(),1,27,.23),cavityArea:.03}
  const seen=[]
  const r=await chooseMouthState(photo,{upperLip:.2,jawOpen:.2},async c=>{
    seen.push(c.name)
    const appearance=shaped(prof([3,4]),1.6)
    if(c.name==='open')appearance.teeth[4]=.5
    return {appearance,geometry}
  })
  assert.equal(r.kept,'baseline')
  assert.ok(seen.includes('bite'))
  assert.ok(!seen.includes('bitePose'))
})

test('contact beats a close nonbite only on a better tooth exposure and a positive mask',async()=>{
  const teeth=n=>Array.from({length:n},(_,i)=>[i,20,7])
  const photo=shaped(mapped(...teeth(10)),1)
  const choose=(count,touching,ratio,curve=.05)=>chooseMouthState(photo,{},async c=>{
    const b=c.name==='bite'
    const appearance=b?{...shaped(mapped(...teeth(count)),ratio),touching}:mapped(...teeth(9))
    return {appearance,geometry:{...geometry,curve:b?curve:.05}}
  })
  assert.equal((await choose(10,0,1)).kept,'baseline')
  assert.equal((await choose(10,null,1)).kept,'baseline')
  assert.equal((await choose(10,1,2,.21)).kept,'bite')
  assert.equal((await choose(10,1,2,.35)).kept,'bite')
  assert.equal((await choose(10,1,2,.3502)).kept,'baseline')
  assert.equal((await choose(11,1,1,.09)).kept,'baseline')
})

test('probe the detected pose with full bite and bounded additional lift',async()=>{
  const target=shaped(prof([3]),1)
  const seen=[]
  await chooseMouthState(target,{smile:.7,upperLip:.87,stretch:.3,lowerLip:.2},async c=>{
    if(c.name.startsWith('biteFull')||c.name==='biteRelease')seen.push([c.expression,c.raw])
    return {appearance:{...shaped(prof([3]),1.4),touching:0},geometry}
  })
  assert.deepEqual(seen[0],[{smile:.7,upperLip:.87,stretch:.3,lowerLip:.2},{mouthLowerLipBiteL:1,mouthLowerLipBiteR:1}])
  assert.equal(seen[1][0].upperLip,1)
  assert.equal(seen.length,3)
  assert.deepEqual(seen[2][0],{smile:.7,upperLip:.87,stretch:.3,lowerLip:0})
})

test('prefer broader contact among close matches but never override a closer open pose',async()=>{
  const patch=n=>mapped(...Array.from({length:n},(_,i)=>[i,20,7]))
  const target=shaped(patch(10),1)
  const choose=open=>chooseMouthState(target,{},async c=>{
    const count={bite:1,'bite+':2}[c.name]
    if(count)return {appearance:{...patch(10),touching:count},geometry:{...geometry,curve:count===1?.26:.28}}
    return {appearance:patch(open&&c.name!=='open'?8:9),geometry}
  })
  assert.equal((await choose(false)).name,'bite+')
  assert.equal((await choose(true)).name,'open')
})
