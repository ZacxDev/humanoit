// The mouth-state step: mouth appearance read from pixels (one row of teeth,
// two rows, a closed mouth), the states it renders, and the chooser that keeps
// the detected expression unless a state's render looks more like the photo.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mouthAppearance,mouthCandidates,chooseMouthState,mouthGeometry,stateScore,refinements,mouthDistance} from '../../src/app/match-image/mouth-state.js'

// A synthetic 200x200 mouth: corners (50,100) and (150,100), outer lip from
// y 80 (point 0) to y 124 (point 17). Bands of colour by pixel row; a stand-in
// parser returns the class of the nearest of four colours, so these tests
// cover the sampling and profiles, not the network (mouth-parser tests).
const W=200,H=200
const OUTER=[61,185,40,39,37,0,267,269,270,409,291,375,321,405,314,17,84,181,91,146]
const INNER=[78,191,80,81,82,13,312,311,310,415,308,324,318,402,317,14,87,178,88,95]
const SKIN=[222,172,150],LIP=[176,82,92],TEETH=[244,242,236],DARK=[38,18,22]
const parse=(rgba,size)=>{
  const out=new Uint8Array(size*size),ref=[[SKIN,1],[LIP,6],[TEETH,7],[DARK,0]]
  for(let i=0;i<size*size;i++){
    let best=0,bd=Infinity
    for(const [c,k] of ref){const d=(rgba[4*i]-c[0])**2+(rgba[4*i+1]-c[1])**2+(rgba[4*i+2]-c[2])**2;if(d<bd){bd=d;best=k}}
    out[i]=best
  }
  return out
}
function scene(bands,{top=80,bottom=124,inner=[100,100]}={}){
  const data=new Uint8ClampedArray(W*H*4)
  const inLips=(x,y)=>{const t=(x-100)/50;if(Math.abs(t)>=1)return false;const h=1-t*t;return y>=100-(100-top)*h&&y<=100+(bottom-100)*h}
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
    let c=inLips(x,y)?LIP:SKIN
    for(const [y0,y1,col] of bands)if(inLips(x,y)&&y>=y0&&y<y1)c=col
    data.set([...c,255],4*(y*W+x))
  }
  // Detector points (image heights about the centre, y up).
  const pt=(x,y)=>({x:(x-W/2)/H,y:.5-y/H,confidence:1})
  const points=[]
  const edge=(x,h,half=50)=>{const t=(x-100)/half;return 100+h*(1-t*t)}
  // Outer contour: 61 .. 291 along the upper lip edge, back along the lower.
  OUTER.forEach((k,i)=>{const x=i<=10?50+10*i:150-10*(i-10);points[k]=pt(x,i<=10?edge(x,top-100):edge(x,bottom-100))})
  // Inner contour: corners at x 55 and 145, from y inner[0] down to inner[1].
  INNER.forEach((k,i)=>{const x=i<=10?55+9*i:145-9*(i-10);points[k]=pt(x,i<=10?edge(x,inner[0]-100,45):edge(x,inner[1]-100,45))})
  points[0]=pt(100,top);points[17]=pt(100,bottom);points[61]=pt(50,100);points[291]=pt(150,100)
  // The crop is square around the landmarks: give it a face-sized frame.
  points[10]=pt(100,20);points[152]=pt(100,180);points[234]=pt(20,100);points[454]=pt(180,100)
  return {pixels:{data,width:W,height:H},points}
}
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
const shaped=(p,ratio,cols=20)=>({...p,teethCols:cols,lowerLipRatio:ratio})

test('chooser: a photo that reads as a bite takes a bite render that reads as one, then refines among bite reads',async()=>{
  // The row profiles prefer the baseline (distance 0); the shape decides.
  const photo=shaped(prof([2,3,4]),1)
  const reads={baseline:prof([2,3,4]),closed:prof(),upper:prof([2,3,4]),open:prof([2,3,4]),
    bite:shaped(prof([2,3,4,5,6]),1.2),'bite-':shaped(prof([2,3,4,5]),1.48),'bite+':shaped(prof([2,3,4]),1.49)}
  const seen=[]
  const r=await chooseMouthState(photo,{smile:.17,stretch:.37,upperLip:.25},async c=>{seen.push(c.name);return {appearance:reads[c.name],geometry}})
  assert.deepEqual(seen,['baseline','bite','bite-','bite+'])
  // bite+ is nearer still but no longer reads as a bite (1.49).
  assert.equal(r.name,'bite-')
  assert.deepEqual(r.raw,{jawBack:1,mouthLowerLipRollInL:1,mouthLowerLipRollInR:1})
  assert.deepEqual(r.expression,{smile:.17,upperLip:.35})
  assert.equal(r.before,0);assert.equal(r.after,.0833)
})

test('chooser: a bite render that does not read as a bite falls back to the other states',async()=>{
  const photo=shaped(prof([2,3,4]),1)
  const reads={baseline:prof([2,3,4,5,6,7]),closed:prof(),upper:prof([2,3,4]),open:prof([2,3,4,5,6,7],[8]),
    bite:shaped(prof([2,3,4]),2),'upper-':prof([2]),'upper+':prof([2,3,4,5])}
  const seen=[]
  const r=await chooseMouthState(photo,{smile:.17,stretch:.37,upperLip:.25},async c=>{seen.push(c.name);return {appearance:reads[c.name],geometry}})
  assert.deepEqual(seen,['baseline','bite','closed','upper','open','upper-','upper+'])
  assert.equal(r.name,'upper')
})

test('chooser: a photo that does not read as a bite is never offered the bite',async()=>{
  // Teeth over a full lower lip (2 upper-lip heights): the bite render matches the profile exactly, but is not tried.
  for(const photo of [shaped(prof([2,3,4]),2),prof([2,3,4]),shaped(prof([2,3,4]),1,0)]){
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

test('distance: teeth rows, plus lip rows (weight 1) and cavity rows (weight 0)',()=>{
  const row=(...on)=>Array.from({length:12},(_,i)=>on.includes(i)?1:0)
  const a={teeth:row(3),lips:row(6,7),cavity:row()},b={teeth:row(),lips:row(),cavity:row(4,5)}
  // (1 teeth + 2 lips + 0 x 2 cavity) / 12 rows; cavity at weight .5 adds 1/12.
  assert.equal(mouthDistance(a,b),.25)
  assert.equal(mouthDistance(a,b,{cavity:.5}),.3333)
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
  // The closed render matches the photo, but opens the eyes by 60 %: 0 + 2 x .6 > 2/12 - .05.
  const eyes=await chooseMouthState(photo,{smile:.4,jawOpen:.2},async c=>({appearance:reads[c.name],
    geometry:c.name==='closed'?{...geometry,eye:.48}:geometry}))
  assert.equal(eyes.kept,'baseline')
  assert.equal(stateScore(photo,{appearance:reads.closed,geometry:{...geometry,eye:.48}},{geometry}),1.2)
  // Curvature: .05 -> .25 costs 2 x .2.
  assert.equal(stateScore(photo,{appearance:reads.closed,geometry:{...geometry,curve:.25}},{geometry}),.4)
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
