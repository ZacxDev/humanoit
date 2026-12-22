import {test} from 'node:test'
import assert from 'node:assert/strict'
import {expressionFromBlendshapes,mouthActivation,mouthWeight,blendshapesOf,applyExpression} from '../../src/app/match-image/expression.js'
import {hairColor,HAIR_COLOR_COVER,HAIR_SKIN_MARGIN} from '../../src/app/match-image/hair.js'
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

// hairColor: expected values computed independently (Python, CIE 1976 Lab,
// D65) from the scene's geometry: 5572 hair pixels over the face box (234-454 = .2364
// wide, 10-152 = .32 tall) in a 320 px tall image = cover .719; hair #34221a vs skin #e0b4a0 = 62.2 ΔE.
const sceneMask=(keep=()=>true)=>{
  const {pixels,points,hairMask}=scene(),{width,height}=hairMask,ratio=width/height
  for(let v=0;v<height;v++)for(let u=0;u<width;u++)
    if(!keep(((u+.5)/width-.5)*ratio,.5-(v+.5)/height))hairMask.data[v*width+u]=0
  return {pixels,points,mask:hairMask}
}
const paint=(pixels,mask,rgb)=>{for(let i=0;i<mask.data.length;i++)if(mask.data[i])pixels.data.set(rgb,4*i);return pixels}

test('hair colour: read from the segmenter mask, compared with the skin',()=>{
  const {pixels,points,mask}=sceneMask()
  assert.deepEqual(hairColor(pixels,mask,points),{color:'#34221a',cover:.719,fromSkin:62.2})
  // White hair over pale skin is hair, not skin (25.0 ΔE apart).
  assert.deepEqual(hairColor(paint(pixels,mask,[236,234,230]),mask,points),{color:'#eceae6',cover:.719,fromSkin:25})
  assert.deepEqual(hairColor(pixels,mask,points.map((p,i)=>i===151?undefined:p)),{reason:'face not fully in view'})
})

test('hair colour: too little hair in the mask (bald, thin, covered) is skipped',()=>{
  // Mask cut to the top of the ring: 944 px = cover .122, 1184 px = .153 (HAIR_COLOR_COVER .13).
  const low=sceneMask((x,y)=>y>.2),high=sceneMask((x,y)=>y>.19)
  assert.deepEqual(hairColor(low.pixels,low.mask,low.points),{reason:'too little hair in view',cover:.122})
  assert.deepEqual(hairColor(high.pixels,high.mask,high.points),{color:'#34221a',cover:.153,fromSkin:62.2})
  assert.equal(HAIR_COLOR_COVER,.13)
})

test('hair colour: mask pixels the colour of the skin (a scarf, a bald scalp) are not hair',()=>{
  // 4.27 ΔE from the skin: skipped; 5.87: written (HAIR_SKIN_MARGIN 5).
  const near=sceneMask(),far=sceneMask()
  assert.deepEqual(hairColor(paint(near.pixels,near.mask,[210,170,150]),near.mask,near.points),
    {reason:'hair too close to the skin colour (covered or bald head?)',cover:.719,fromSkin:4.3})
  assert.deepEqual(hairColor(paint(far.pixels,far.mask,[205,166,147]),far.mask,far.points),{color:'#cda693',cover:.719,fromSkin:5.9})
  assert.equal(HAIR_SKIN_MARGIN,5)
})

test('hair colour: beard (inside the oval, below the chin) and highlights do not reach it',()=>{
  // Hair only above y .1 (3288 px), so the 1656 masked beard pixels inside the
  // oval are a third of the mask: luminance trimming alone could not drop them.
  const {pixels,points,mask}=sceneMask((x,y)=>y>.1)
  const {width,height}=mask,ratio=width/height
  for(let v=0;v<height;v++)for(let u=0;u<width;u++){
    const x=((u+.5)/width-.5)*ratio,y=.5-(v+.5)/height,i=v*width+u
    // Green-grey beard as bright as the hair, inside the oval and below the chin.
    if((x/.12)**2+(y/.16)**2<1&&y<-.06||y<-.17&&y>-.3&&Math.abs(x)<.1){mask.data[i]=1;pixels.data.set([20,45,20],4*i)}
    // A few glints on the hair (well under a quarter of it).
    else if(mask.data[i]&&u%9===0)pixels.data.set([255,255,255],4*i)
  }
  assert.equal(hairColor(pixels,mask,points).color,'#34221a')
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
  assert.deepEqual(p.steps.map(s=>s.region),['body','face','appearance','mouthState','mouth','nose','hair'])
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
  assert.deepEqual(p.steps.map(s=>s.region),['head','expression','face','appearance','mouthState','mouth','nose','hair'])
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
