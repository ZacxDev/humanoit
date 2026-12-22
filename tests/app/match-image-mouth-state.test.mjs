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

test('photo read: a bite needs the shape and lips apart by .01205 to .2113 corner spans',()=>{
  const at=(opening,lowerLipRatio=1,teethCols=20)=>photoReadsAsBite({teethCols,lowerLipRatio,opening,anchors:{teeth:100},upperTeeth:.2,lowerTeeth:0})
  assert.deepEqual([.012,.01205,.1,.2113,.2114].map(o=>at(o)),[false,true,true,true,false])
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
    {name:'bite',expression:{smile:.17,browInner:.2,upperLip:.5},raw:{jawBack:1,mouthLowerLipRollInL:1,mouthLowerLipRollInR:1}},
    {name:'open',expression:{smile:.17,stretch:.37,upperLip:.25,browInner:.2,jawOpen:.3,lowerLip:.3},raw:{}}])
  // Nothing parts the lips: no separate closed state.
  assert.deepEqual(mouthCandidates({smile:.5}).map(c=>c.name),['baseline','upper','bite','open'])
  assert.deepEqual(refinements(mouthCandidates({smile:.5})[2]).map(c=>[c.name,c.expression.upperLip]),[['bite-',.35],['bite+',.65]])
  assert.deepEqual(refinements(mouthCandidates({smile:.5})[3]).map(c=>[c.name,c.expression.jawOpen]),[['open-',.15],['open+',.45]])
})

// A profile with teeth in `teeth` rows and cavity in `cavity` rows.
const prof=(teeth=[],cavity=[])=>({teeth:Array.from({length:12},(_,i)=>teeth.includes(i)?1:0),lips:Array(12).fill(0),cavity:Array.from({length:12},(_,i)=>cavity.includes(i)?1:0)})
const geometry={curve:.05,eye:.3,span:.7}

// The bite shape: teeth in `cols` columns, lower lip below them `ratio` upper-lip heights (bite below 1.4835).
const shaped=(p,ratio,cols=20,opening=.14)=>({...p,eye:.3,teethCols:cols,lowerLipRatio:ratio,opening,anchors:{teeth:100},upperTeeth:.2,lowerTeeth:0})

// A .12 change in curvature costs .06, so only the profile competition applies.
const moved=c=>c.name==='bite'?{...geometry,curve:.17}:geometry

test('chooser: a photo that reads as a bite offers the bite, taken when it wins on the score, refined among bite reads',async()=>{
  const photo=shaped(prof([2,3,4,5,6]),1)
  // bite costs .05 + .06; bite+ would be nearer than bite- but no longer reads as a bite (1.49).
  const reads={baseline:prof([2,3,4]),closed:prof(),upper:prof([2,3,4]),open:prof([2,3,4,5,6,7,8]),
    bite:shaped(prof([2,3,4,5,6]),1.2),'bite-':shaped(prof([2,3,4,5,6]),1.48),'bite+':shaped(prof([2,3,4,5,6]),1.49)}
  reads['bite-'].teeth[6]=.5;reads['bite+'].teeth[6]=1
  reads.bite.teeth[7]=.6
  const seen=[]
  const r=await chooseMouthState(photo,{smile:.17,stretch:.37,upperLip:.25},async c=>{seen.push(c.name);return {appearance:reads[c.name],geometry:moved(c)}})
  assert.deepEqual(seen,['baseline','bite','closed','upper','open','bite-','bite+'])
  assert.equal(r.name,'bite-')
  assert.deepEqual(r.raw,{jawBack:1,mouthLowerLipRollInL:1,mouthLowerLipRollInR:1})
  assert.deepEqual(r.expression,{smile:.17,upperLip:.35})
  assert.equal(r.before,.1667);assert.equal(r.after,.0417)
})

test('chooser: a bite render that reads as a bite is not forced when it does not beat the baseline',async()=>{
  // Round 4 took this bite for its shape alone; the row profiles prefer the baseline (distance 0).
  const photo=shaped(prof([2,3,4]),1)
  const reads={baseline:prof([2,3,4]),closed:prof(),upper:prof([2,3,4]),open:prof([2,3,4]),
    bite:shaped(prof([2,3,4,5,6]),1.2),'bite-':shaped(prof([2,3,4,5]),1.48),'bite+':shaped(prof([2,3,4]),1.49)}
  const seen=[]
  const r=await chooseMouthState(photo,{smile:.17,stretch:.37,upperLip:.25},async c=>{seen.push(c.name);return {appearance:reads[c.name],geometry:moved(c)}})
  assert.deepEqual(seen,['baseline','bite','closed','upper','open'])
  assert.equal(r.kept,'baseline')
  assert.equal(r.name,undefined)
  // The .0417 profile improvement cannot offset .06 geometry cost: the baseline stays.
  const near=shaped(prof([2,3,4,5,6]),1),nearReads={baseline:prof([2,3,4,5]),closed:prof(),upper:prof([2,3]),open:prof([2,3,4,5,6,7,8,9]),
    bite:shaped(prof([2,3,4,5,6]),1.2)}
  nearReads.bite.teeth[6]=.5
  assert.equal((await chooseMouthState(near,{smile:.4,upperLip:.2},async c=>({appearance:nearReads[c.name],geometry:moved(c)}))).kept,'baseline')
  // An upper-teeth render nearer than the bite render wins, though the photo and the bite render read as bites.
  const upper=await chooseMouthState(photo,{smile:.17,stretch:.37,upperLip:.25},async c=>({appearance:{baseline:prof([2,3,4,5,6,7]),
    closed:prof(),upper:prof([2,3,4]),bite:shaped(prof([2,3,4,5]),1.2),open:prof([2,3,4,5,6,7,8]),'upper-':prof([2]),'upper+':prof([2,3,4,5])}[c.name],geometry:moved(c)}))
  assert.equal(upper.name,'upper')
})

test('chooser: a bite render that does not read as a bite falls back to the other states',async()=>{
  // The bite render matches the photo's profile exactly (0) but shows a full lower lip (2): it does not count.
  const photo=shaped(prof([2,3,4]),1)
  const reads={baseline:prof([2,3,4,5,6,7]),closed:prof(),upper:prof([2,3]),open:prof([2,3,4,5,6,7],[8]),
    bite:shaped(prof([2,3,4]),2),'upper-':prof([2]),'upper+':prof([2,3,4,5])}
  const seen=[]
  const r=await chooseMouthState(photo,{smile:.17,stretch:.37,upperLip:.25},async c=>{seen.push(c.name);return {appearance:reads[c.name],geometry}})
  assert.deepEqual(seen,['baseline','bite','closed','upper','open','upper-','upper+'])
  assert.equal(r.name,'upper')
})

test('chooser: a photo that does not read as a bite is never offered the bite',async()=>{
  // Teeth over a full lower lip (2 upper-lip heights): the bite render matches the profile exactly, but is not tried.
  // Also the bite shape with the lips wide open (.25).
  for(const photo of [shaped(prof([2,3,4]),2),prof([2,3,4]),shaped(prof([2,3,4]),1,0),shaped(prof([2,3,4]),1,20,.25)]){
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

test('near closure blocks every new opening, but permits a better closed render',async()=>{
  const choose=async(opening,closed)=>{
    const photo=shaped(prof([3,4]),2,20,opening)
    const seen=[]
    const pick=await chooseMouthState(photo,{upperLip:.2},async c=>{
      seen.push(c.name)
      return {geometry,appearance:c.name==='baseline'||(c.name==='closed'&&!closed)?prof():photo}
    })
    return [pick.kept,seen]
  }
  assert.deepEqual(await choose(.012,false),['baseline',['baseline','closed']])
  assert.deepEqual(await choose(.012,true),['closed',['baseline','closed']])
  assert.equal((await choose(.0121,false))[0],'upper')
})

test('canonical bite can beat a perfect profile only within the geometry budget',async()=>{
  const target=shaped(prof([3]),1)
  const pick=curve=>chooseMouthState(target,{upperLip:.2},async c=>c.name==='bite'
    ?{appearance:shaped(prof([3,4,5]),1.483),geometry:{...geometry,curve}}
    :{appearance:target,geometry})
  const r=await pick(.15)
  assert.equal(r.name,'bite')
  assert.equal(r.before,0)
  assert.equal(r.after,.2167)
  assert.deepEqual(r.raw,{jawBack:1,mouthLowerLipRollInL:1,mouthLowerLipRollInR:1})
  assert.equal((await pick(.1501)).kept,'baseline')
})

test('priority includes exactly .05 geometry cost and excludes the next curvature step',async()=>{
  const target=shaped(prof([3]),1)
  const pick=curve=>chooseMouthState(target,{},async c=>({
    appearance:c.name==='bite'?shaped(prof([3,4]),1):target,
    geometry:{...geometry,curve:c.name==='bite'?curve:0}
  }))
  // .5 * (.1 - 0) is exactly the same double as .05.
  assert.equal((await pick(.1)).kept,'bite')
  assert.equal((await pick(.1001)).kept,'baseline')
})

test('width stability requires retained tuck and measures drift from the accepted pose',async()=>{
  const {biteWidthCheck}=await import('../../src/app/match-image/mouth-state.js')
  const photo=shaped(prof([3]),1)
  const read=(curve,ratio=1)=>({appearance:shaped(prof([3]),ratio),geometry:{...geometry,curve}})
  const chosen={name:'bite',before:.4,after:.3,tried:[
    {name:'baseline',read:read(-.12)},{name:'bite',read:read(0)}
  ]}
  assert.deepEqual(biteWidthCheck(photo,chosen,read(.1)),{bite:true,drift:.05,stable:true})
  assert.equal(biteWidthCheck(photo,chosen,read(.1001)).stable,false)
  assert.equal(biteWidthCheck(photo,chosen,read(0,1.484)).stable,false)
  assert.equal(biteWidthCheck({...photo,opening:.25},chosen,read(0)).stable,false)
})

test('priority cannot trade worse photo eye agreement for a small combined cost',async()=>{
  const photo={...shaped(prof([3]),1),eye:.32,anchors:{teeth:120}}
  const pick=eye=>chooseMouthState(photo,{},async c=>c.name==='bite'
    ?{appearance:shaped(prof([3,4]),1),geometry:{...geometry,eye}}
    :{appearance:photo,geometry})
  assert.equal((await pick(.29)).kept,'baseline')
  assert.equal((await pick(.3)).kept,'bite')
  assert.equal((await pick(.31)).kept,'bite')
})

test('a brightness-only patch cannot establish photo bite support',()=>{
  const a={...shaped(prof([3]),1,18),upperTeeth:.2,lowerTeeth:.1,anchors:{teeth:null}}
  assert.equal(photoReadsAsBite(a),false)
  const anchored={...a,anchors:{teeth:100}}
  assert.equal(photoReadsAsBite(anchored,.225),true)
  assert.equal(photoReadsAsBite(anchored,.226),false)
})

test('do not replace an already sealed render with another closed pose',async()=>{
  const check=(opening,teethCols)=>chooseMouthState(prof(),{stretch:.2},async c=>({
    appearance:c.name==='closed'?prof():{...prof([3,4]),opening,teethCols},geometry
  }))
  assert.equal((await check(.012,0)).kept,'baseline')
  assert.equal((await check(.0121,0)).kept,'closed')
  assert.equal((await check(.012,1)).kept,'closed')
})

test('priority abstains without a usable eye target, leaving the ordinary score available',async()=>{
  const photo={...shaped(prof([3]),1),eye:null}
  const check=baseline=>chooseMouthState(photo,{},async c=>({
    appearance:c.name==='bite'?shaped(prof([3]),1):baseline,geometry
  }))
  assert.equal((await check(photo)).kept,'baseline')
  assert.equal((await check(prof())).kept,'bite')
})
