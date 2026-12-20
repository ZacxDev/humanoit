// The mouth-state step: mouth appearance read from pixels (one row of teeth,
// two rows, a closed mouth), the states it renders, and the chooser that keeps
// the detected expression unless a state's render looks more like the photo.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mouthAppearance,mouthCandidates,chooseMouthState,mouthGeometry,stateScore,refinements} from '../../src/app/match-image/mouth-state.js'

// A synthetic 200x200 mouth: corners (50,100) and (150,100), outer lip from
// y 80 (point 0) to y 124 (point 17). Bands of colour by pixel row.
const W=200,H=200
const OUTER=[61,185,40,39,37,0,267,269,270,409,291,375,321,405,314,17,84,181,91,146]
function scene(bands,{top=80,bottom=124,inner=[86,106]}={}){
  const data=new Uint8ClampedArray(W*H*4)
  const skin=[222,172,150],lip=[176,82,92]
  const inLips=(x,y)=>{const t=(x-100)/50;if(Math.abs(t)>=1)return false;const h=1-t*t;return y>=100-(100-top)*h&&y<=100+(bottom-100)*h}
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
    let c=inLips(x,y)?lip:skin
    for(const [y0,y1,col] of bands)if(inLips(x,y)&&y>=y0&&y<y1)c=col
    data.set([...c,255],4*(y*W+x))
  }
  // Detector points (image heights about the centre, y up).
  const pt=(x,y)=>({x:(x-W/2)/H,y:.5-y/H,confidence:1})
  const points=[]
  // Outer contour: 61 .. 291 along the upper lip edge, back along the lower.
  const edge=(x,h)=>{const t=(x-100)/50;return 100+h*(1-t*t)}
  OUTER.forEach((k,i)=>{const x=i<=10?50+10*i:150-10*(i-10);points[k]=pt(x,i<=10?edge(x,top-100):edge(x,bottom-100))})
  points[0]=pt(100,top);points[17]=pt(100,bottom);points[61]=pt(50,100);points[291]=pt(150,100)
  // Inner lip contour (13 upper, 14 lower) and its neighbours.
  for(const [k,x] of [[13,100],[82,90],[312,110],[81,80],[311,120]])points[k]=pt(x,inner[0])
  for(const [k,x] of [[14,100],[87,90],[317,110],[178,80],[402,120]])points[k]=pt(x,inner[1])
  return {pixels:{data,width:W,height:H},points}
}
const TEETH=[244,242,236],DARK=[38,18,22]
const rows=a=>a.map(v=>v>=.5?1:0)

test('appearance: a closed mouth shows no teeth and no cavity rows',()=>{
  const {pixels,points}=scene([])
  const a=mouthAppearance(pixels,points)
  assert.deepEqual(rows(a.teeth),[0,0,0,0,0,0,0,0,0,0,0,0])
  assert.deepEqual(rows(a.cavity),[0,0,0,0,0,0,0,0,0,0,0,0])
  // The contour is a polygon through 20 points: skin between it and the
  // curved lip edge must not be sampled (it is lighter and paler than the lips).
  assert.equal(Math.max(...a.teeth),0)
})

test('appearance: each lip is read against its own colour, and a saturated highlight is not teeth',()=>{
  // A darker upper lip (L ~10 below the lower) over a closed seam at y 100.
  const dark=scene([[80,100,[140,58,70]],[100,124,[196,100,110]]],{inner:[100,100]})
  assert.deepEqual(rows(mouthAppearance(dark.pixels,dark.points).cavity),[0,0,0,0,0,0,0,0,0,0,0,0])
  // A light but saturated band on the lower lip (gloss over red lips), 20 L
  // above the lip and as chromatic (C 39 vs 41): at most a trace of teeth.
  const gloss=scene([[102,108,[236,140,150]]],{inner:[100,100]})
  assert.ok(Math.max(...mouthAppearance(gloss.pixels,gloss.points).teeth)<.15)
})

test('appearance: one row of upper teeth differs from two rows by where the teeth are',()=>{
  // Upper row: teeth from the inner upper lip (86) down to 100; lower lip below.
  const one=scene([[86,100,TEETH]],{inner:[86,100]})
  const two=scene([[86,100,TEETH],[100,112,TEETH]],{inner:[86,112]})
  const a=mouthAppearance(one.pixels,one.points),b=mouthAppearance(two.pixels,two.points)
  // Rows are 44/12 px tall from y 80, sampled at their centres 81.8, 85.5,
  // 89.2, 92.8, 96.5, 100.2, 103.8, 107.5, 111.2, ...
  assert.deepEqual(rows(a.teeth),[0,0,1,1,1,0,0,0,0,0,0,0])
  assert.deepEqual(rows(b.teeth),[0,0,1,1,1,1,1,1,1,0,0,0])
  assert.ok(b.lowerTeeth>a.lowerTeeth+.2,`${b.lowerTeeth} vs ${a.lowerTeeth}`)
})

test('appearance: a dark cavity between the rows scores as cavity, not teeth',()=>{
  const {pixels,points}=scene([[86,95,TEETH],[95,104,DARK],[104,112,TEETH]],{inner:[86,112]})
  const a=mouthAppearance(pixels,points)
  assert.deepEqual(rows(a.cavity),[0,0,0,0,1,1,1,0,0,0,0,0])
  assert.deepEqual(rows(a.teeth),[0,0,1,1,0,0,0,1,1,0,0,0])
})

test('appearance: no pixels or missing lip points read as nothing',()=>{
  const {pixels,points}=scene([])
  assert.equal(mouthAppearance(null,points),null)
  const missing=[...points];delete missing[17]
  assert.equal(mouthAppearance(pixels,missing),null)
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
const prof=(teeth=[],cavity=[])=>({teeth:Array.from({length:12},(_,i)=>teeth.includes(i)?1:0),cavity:Array.from({length:12},(_,i)=>cavity.includes(i)?1:0)})
const geometry={curve:.05,eye:.3,span:.7}

test('chooser: a bite photo picks the bite render, then refines its amount',async()=>{
  const photo=prof([2,3,4])
  const reads={baseline:prof([2,3,4,5,6,7]),closed:prof(),upper:prof([4]),bite:prof([2,3]),open:prof([2,3,4,5,6,7],[8]),
    'bite-':prof([3]),'bite+':prof([2,3,4])}
  const seen=[]
  const r=await chooseMouthState(photo,{smile:.17,stretch:.37,upperLip:.25},async c=>{seen.push(c.name);return {appearance:reads[c.name],geometry}})
  assert.deepEqual(seen,['baseline','closed','upper','bite','open','bite-','bite+'])
  assert.equal(r.name,'bite+')
  assert.deepEqual(r.raw,{jawBack:1,mouthLowerLipRollInL:1,mouthLowerLipRollInR:1})
  assert.deepEqual(r.expression,{smile:.17,upperLip:.65})
  assert.equal(r.before,.25);assert.equal(r.after,0)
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

test('chooser: a state that moves the smile curvature or the eyes pays for it; the corner span does not',async()=>{
  const photo=prof()
  const reads={baseline:prof([3,4]),closed:prof(),upper:prof([3,4,5]),bite:prof([2,3,4]),open:prof([3,4,5])}
  // The closed render matches the photo, but opens the eyes by 20 %: 0 + 2 x .2 > 2/12.
  const eyes=await chooseMouthState(photo,{smile:.4,jawOpen:.2},async c=>({appearance:reads[c.name],
    geometry:c.name==='closed'?{...geometry,eye:.36}:geometry}))
  assert.equal(eyes.kept,'baseline')
  assert.equal(stateScore(photo,{appearance:reads.closed,geometry:{...geometry,eye:.36}},{geometry}),.4)
  // Curvature: .05 -> .15 costs 2 x .1.
  assert.equal(stateScore(photo,{appearance:reads.closed,geometry:{...geometry,curve:.15}},{geometry}),.2)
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
