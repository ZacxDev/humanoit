import {test} from 'node:test'
import assert from 'node:assert/strict'
import {expressionFromBlendshapes,mouthActivation,mouthWeight,blendshapesOf,applyExpression} from '../../src/app/match-image/expression.js'
import {sampleHair,oval} from '../../src/app/match-image/hair.js'
import {applyAppearance} from '../../src/app/appearance/apply.js'
import {classify} from '../../src/app/match-image/classify.js'
import {planMatch} from '../../src/app/match-image/plan.js'
import {outsidePaths} from '../../src/app/match-image/diff.js'
import {pose,face,scene} from './fixtures/match-image.mjs'
import {detected} from './fixtures/match-image-real.mjs'

test('blendshapes → expression ids: averages, signed gaze/jaw, noise floor, clamp',()=>{
  const b={mouthSmileLeft:.42,mouthSmileRight:.6,mouthUpperUpLeft:.26,mouthUpperUpRight:.38,
    eyeLookOutLeft:.88,eyeLookInRight:.86,eyeLookInLeft:.02,eyeLookOutRight:.04,
    eyeBlinkLeft:.31,eyeBlinkRight:.07,jawOpen:.05,jawLeft:.03,jawRight:.33,browInnerUp:1.4,cheekPuff:.099}
  assert.deepEqual(expressionFromBlendshapes(b),{browInner:1,blinkL:.31,lookX:-.84,smile:.51,upperLip:.32,jawShift:-.3})
  assert.equal(expressionFromBlendshapes(null),null)
  assert.deepEqual(expressionFromBlendshapes({}),{})
})

test('a mirrored retry swaps blendshape sides back to the subject',()=>{
  const f={retry:true,blendshapes:{eyeBlinkLeft:.8,eyeBlinkRight:.1,jawOpen:.4,mouthSmileLeft:.2}}
  assert.deepEqual(blendshapesOf(f),{eyeBlinkRight:.8,eyeBlinkLeft:.1,jawOpen:.4,mouthSmileRight:.2})
  assert.equal(blendshapesOf({...f,retry:false}),f.blendshapes)
  assert.deepEqual(classify({face:{...face(),retry:false,matrix:face().matrix,blendshapes:f.blendshapes}}).face.expression.blinkL,.8)
  assert.deepEqual(classify({face:{...face(),retry:true,matrix:face({retry:true}).matrix,blendshapes:f.blendshapes}}).face.expression.blinkR,.8)
})

test('mouth activation and the shape-fit weight for mouth/jaw/chin landmarks',()=>{
  assert.equal(mouthWeight({}),1)
  assert.equal(mouthWeight({mouthSmileLeft:.1,mouthSmileRight:.1}),.75)
  assert.equal(mouthWeight({jawOpen:.3}),.25)
  assert.equal(mouthWeight({mouthUpperUpLeft:.2,mouthUpperUpRight:.36}),.3)
  assert.equal(mouthWeight({mouthSmileLeft:.42,mouthSmileRight:.59}),0)
  // A pressed (closed) mouth and gaze do not count as a mouth pose.
  assert.equal(mouthWeight({mouthPressLeft:.9,eyeLookOutLeft:.9}),1)
  assert.equal(mouthActivation({mouthFunnel:.22,mouthPucker:.13}),.22)
})

test('expression applies like a Face-panel preset: replaces values, clears raw overrides',()=>{
  const s={head:{jaw:1,expression:{frown:.4,lookX:.2},rawExpression:{'CTRL_expressions.jawOpen':.5}}}
  assert.deepEqual(applyExpression(s,{smile:.5}).head,{jaw:1,expression:{smile:.5},rawExpression:{}})
})

test('hair colour: samples the band above the brows outside the face oval',()=>{
  const {pixels,points,mask}=scene()
  const masked=sampleHair(pixels,points,{inside:mask})
  assert.equal(masked.color,'#34221a')
  assert.equal(masked.masked,true)
  assert.deepEqual([masked.spread,masked.uniform],[0,true])
  assert.ok(masked.samples>200,String(masked.samples))
  // Without a mask the narrower band still lands on hair, not skin or background.
  assert.equal(sampleHair(pixels,points).color,'#34221a')
  // Below the brows the band reaches cheeks, ears and background: a mid-grey
  // there (which luminance trimming cannot drop) must not reach the colour.
  const grey=scene({background:[120,120,120]})
  assert.equal(sampleHair(grey.pixels,grey.points).color,'#34221a')
  // Missing oval landmarks or too few pixels: no guess.
  assert.equal(sampleHair(pixels,points.map((p,i)=>i===10?undefined:p)),null)
  assert.equal(sampleHair({data:new Uint8ClampedArray(4),width:1,height:1},points),null)
})

test('hair colour: the person mask keeps background out where the band overshoots the hair',()=>{
  // Hair only in a thin ring; the band beyond it is bright green background.
  const {pixels,points}=scene({background:[0,255,0]})
  const thin=(x,y)=>((x/.12)**2+(y/.16)**2)<=1.25**2&&y>-.05
  const {data,width,height}=pixels,ratio=width/height
  for(let v=0;v<height;v++)for(let u=0;u<width;u++){
    const x=((u+.5)/width-.5)*ratio,y=.5-(v+.5)/height
    if(!thin(x,y)&&((x/.12)**2+(y/.16)**2)>1)data.set([0,255,0,255],4*(v*width+u))
  }
  assert.equal(sampleHair(pixels,points,{inside:thin}).color,'#34221a')
  // Control: the same wide band with a mask that admits everything picks up green.
  assert.notEqual(sampleHair(pixels,points,{inside:()=>true}).color,'#34221a')
})

test('hair colour: a mixed band (background, veil, shading) is measured as not uniform',()=>{
  const {pixels,points}=scene()
  const {data,width,height}=pixels,ratio=width/height
  // Stripe the hair band light/dark, like hair against a busy background.
  for(let v=0;v<height;v++)for(let u=0;u<width;u++){
    const x=((u+.5)/width-.5)*ratio,y=.5-(v+.5)/height
    const k=4*(v*width+u)
    if(data[k]===52&&(u>>2)%2)data.set([200,170,120],k)
  }
  const mixed=sampleHair(pixels,points)
  assert.ok(mixed.spread>60,String(mixed.spread))
  assert.equal(mixed.uniform,false)
})

// Expected states produced by running the PRE-SPLIT inline commit body
// (4e88a0b src/app/appearance/solve.js:178-179, extracted verbatim).
test('applyAppearance reproduces the pre-split solveAppearance commit',()=>{
  const base=()=>({head:{jaw:1},look:{skin:'#aaaaaa',hairColor:'#111111'},targets:{1:2}})
  const state={head:{jaw:5,brows:1},look:{skin:'#bbbbbb',hairColor:'#111111',eyeColor:'#334455'},targets:{1:9}}
  const H0={jaw:1},H1={jaw:5,brows:1},L0={skin:'#aaaaaa',hairColor:'#111111'},L1={skin:'#bbbbbb',hairColor:'#111111',eyeColor:'#334455'}
  const cases=[
    [{},H0,L0],[{skin:{changed:1}},H0,L1],[{cheeks:{changed:2}},H1,L0],[{brows:{changed:1}},H1,L1],
    [{light:{changed:1}},H1,L1],[{skin:{changed:1},cheeks:{changed:1},brows:{changed:0}},H1,L1]
  ]
  for(const [i,[info,head,look]] of cases.entries())
    assert.deepEqual(JSON.parse(JSON.stringify(applyAppearance(base(),{state,info}))),{head,look,targets:{1:2}},'case '+i)
})

test('close-up with shoulders and arms still fits the upper-body pose, plus the face',()=>{
  // Waist-up portrait: shoulders and arms visible, hips out of frame.
  const found={pose:pose({regions:{legs:0,feet:0},conf:{23:0,24:0}}),face:face({height:.27,cy:.3})}
  const c=classify(found)
  assert.equal(c.closeUp,true)
  assert.deepEqual(c.view,{angle:'Front',confidence:.75,width:null,upper:true})
  const p=planMatch(c)
  assert.deepEqual(p.steps.map(s=>s.region),['body','face','nose','appearance','hair'])
  assert.deepEqual(p.steps[0],{region:'body',face:false,angle:'Front',scope:'pose'})
  assert.ok(p.allowedPaths.includes('angles.upperarm_l')&&!p.allowedPaths.includes('angles.spine_04'))
  // A turned face does not confirm a Front upper body.
  assert.equal(classify({...found,face:face({height:.27,cy:.3,yaw:35})}).view.angle,'ambiguous')
  // No face and reversed shoulders: an upper-body Back.
  assert.equal(classify({pose:pose({view:'back',regions:{legs:0,feet:0},conf:{23:0,24:0}})}).view.angle,'Back')
  // Reversed shoulders WITH a face hit is a mirrored front, not a back.
  assert.equal(classify({pose:pose({view:'back',regions:{legs:0,feet:0},conf:{23:0,24:0}}),face:face({height:.27,cy:.3})}).view.angle,'ambiguous')
})

test('merge guard: appearance may change look but not hair colour unless hair is planned',()=>{
  const base={look:{skin:'#a',hairColor:'#1'},head:{}}
  const next={look:{skin:'#b',hairColor:'#2'},head:{}}
  const p=planMatch(classify({face:face()}),{engine:'momentum'})
  assert.deepEqual(outsidePaths(base,next,['look'],['look.hairColor']),['look.hairColor'])
  assert.deepEqual(outsidePaths(base,next,['look'],[]),[])
  assert.deepEqual(p.deniedPaths,[])
  assert.deepEqual(planMatch(classify({pose:pose(),face:null})).deniedPaths,['look.hairColor','look.hair','look.groom','look.showHair','look.head','look.shade','attachments.groom'])
})

test('real Mona Lisa crop: the gaze and squint reach the expression step before the shape fit',()=>{
  const c=classify(detected('face'))
  const p=planMatch(c)
  assert.deepEqual(p.steps.map(s=>s.region),['head','expression','face','nose','appearance','hair'])
  // Turned 14.5 deg to the subject's right, level (roll 0.0 is inside the dead band).
  assert.deepEqual(p.steps[0].angles,{yaw:-14.5,roll:0})
  const e=p.steps[1].values
  assert.ok(e.lookX<-.6&&e.squint>.4&&e.browDown>.2,JSON.stringify(e))
  assert.ok(p.allowedPaths.includes('head.expression')&&p.allowedPaths.includes('head.rawExpression'))
})

test('the only attachments path a plan allows is the groom, with the hair step (the photo is transient; references stay the user\'s)',()=>{
  const cases=[{face:face()},{pose:pose(),face:face({height:.3,cy:.3})},{pose:pose({view:'back'})},
    {pose:pose({regions:{legs:0,feet:0},conf:{23:0,24:0}}),face:face({height:.27,cy:.3})},detected('face'),detected('david'),detected('back')]
  for(const found of cases)for(const options of [{},{locked:true},{fixed:true},{engine:'momentum'}]){
    const p=planMatch(classify(found),options)
    assert.ok(p.steps.length>0||p.notes.length>0)
    const hair=p.steps.some(s=>s.region==='hair')
    assert.deepEqual(p.allowedPaths.filter(a=>a==='attachments'||a.startsWith('attachments.')),hair?['attachments.groom']:[],JSON.stringify(options))
    assert.equal(p.deniedPaths.includes('attachments.groom'),!hair)
  }
})

test('head pose: turn and tilt from the face matrix, dead band, limit, none for a profile',async()=>{
  const {headPose,HEAD_LIMIT}=await import('../../src/app/match-image/plan.js')
  const tilted=m=>({...face(),matrix:m})
  const rollMatrix=deg=>{const t=deg*Math.PI/180;return [Math.cos(t),Math.sin(t),0,0,-Math.sin(t),Math.cos(t),0,0,0,0,1,0,0,0,0,1]}
  // Image eye line falling to the right (roll -8) → head axis 1 = +8.
  const c=classify({face:tilted(rollMatrix(-8))})
  assert.equal(c.face.roll,-8)
  assert.deepEqual(planMatch(c).steps.find(s=>s.region==='head'),{region:'head',angles:{yaw:0,roll:8}})
  assert.equal(classify({face:{...tilted(rollMatrix(-8)),retry:true}}).face.roll,8)
  assert.equal(headPose({yaw:1.5,roll:-1.9}),null)
  assert.deepEqual(headPose({yaw:-45,roll:40}),{yaw:-HEAD_LIMIT,roll:-HEAD_LIMIT})
  assert.equal(planMatch(classify({face:face({yaw:-60})})).steps.some(s=>s.region==='head'),false)
  // Real David head crop: roll -22.1 → tilt 22.1; turned 46.2 → limited to 30.
  assert.deepEqual(headPose(classify(detected('david')).face),{yaw:30,roll:22.1})
})
