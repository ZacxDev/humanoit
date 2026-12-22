import {test} from 'node:test'
import assert from 'node:assert/strict'
import {classify} from '../../src/app/match-image/classify.js'
import {planMatch} from '../../src/app/match-image/plan.js'
import {pose,face,fullBodyFace} from './fixtures/match-image.mjs'

const statuses=c=>Object.fromEntries(Object.entries(c.regions).map(([k,v])=>[k,v.status]))
const all=s=>({head:s,torso:s,arms:s,legs:s,feet:s})

test('front full-body photo: every region applies, view Front, not a close-up',()=>{
  const c=classify({pose:pose(),face:fullBodyFace()})
  assert.equal(c.person,true)
  assert.deepEqual(statuses(c),all('apply'))
  assert.deepEqual(c.view,{angle:'Front',confidence:.9,width:.667})
  assert.equal(c.closeUp,false)
  assert.equal(c.face.band,'front')
})

test('back photo: mirrored shoulders, no face, hidden nose and eyes → Back',()=>{
  const c=classify({pose:pose({view:'back'}),face:null})
  assert.deepEqual(c.view,{angle:'Back',confidence:.9,width:-.667})
  assert.equal(c.face,null)
  assert.equal(c.regions.torso.status,'apply')
})

test('side photo: narrow shoulders → Side',()=>{
  const c=classify({pose:pose({view:'side'}),face:null})
  assert.deepEqual(c.view,{angle:'Side',confidence:.9,width:.1})
})

test('face-only close-up: no pose, the face drives a close-up with the head region',()=>{
  const c=classify({pose:null,face:face({height:.6})})
  assert.equal(c.closeUp,true)
  assert.equal(c.view,null)
  assert.deepEqual(statuses(c),{head:'apply',torso:'absent',arms:'absent',legs:'absent',feet:'absent'})
  assert.deepEqual({band:c.face.band,side:c.face.side},{band:'front',side:null})
})

test('a face resolved on the whole photo gets the face fits at any size in image heights',()=>{
  assert.equal(classify({pose:null,face:face({height:.15})}).closeUp,true)
  // Beside a body: no image-height cutoff (fork/main: CLOSE_UP .25 → false).
  assert.equal(classify({pose:pose(),face:face({height:.15})}).closeUp,true)
  // Found only on the pose-head crop: too small for the detector.
  assert.equal(classify({pose:pose(),face:{...face({height:.15}),crop:{x:0,y:0,side:.3}}}).closeUp,false)
})

test('boundary: beside a body the face needs MIN_FACE_PX 128 (140 px yes, 116 px no; no pose: any size)',()=>{
  const at=(height,pose)=>classify({pose,face:{...face({height}),photo:{width:750,height:1000}}}).closeUp
  assert.equal(at(.14,pose()),true)
  assert.equal(at(.116,pose()),false)
  assert.equal(at(.116,null),true)
})

test('nothing detected → no person, no view',()=>{
  const c=classify({pose:null,face:null})
  assert.equal(c.person,false)
  assert.equal(c.view,null)
  assert.deepEqual(statuses(c),all('absent'))
  assert.equal(classify().person,false)
})

test('front shoulder order, no face, the pose sees the head → a mirrored Back (the head crop found no face)',()=>{
  const c=classify({pose:pose({view:'front'}),face:null})
  assert.deepEqual(c.view,{angle:'Back',confidence:.75,width:.667})
  // Nose below VISIBLE: detectHead never searched the head, so no evidence.
  const unseen=classify({pose:pose({view:'front',conf:{0:.4}}),face:null})
  assert.deepEqual(unseen.view,{angle:'ambiguous',confidence:.5,width:.667})
  // Head-and-shoulders route (no hips): the same rule.
  const upper=pose({regions:{legs:0,feet:0},conf:{23:0,24:0}})
  assert.deepEqual(classify({pose:upper,face:null}).view,{angle:'Back',confidence:.75,width:null,upper:true})
  assert.equal(classify({pose:{...upper,points:upper.points.map((p,i)=>i===0?{...p,confidence:.4}:p)},face:null}).view.angle,'ambiguous')
})

test('boundary: landmark visibility 0.5 (0.56 counts, 0.44 does not)',()=>{
  assert.equal(classify({pose:pose({regions:{legs:.56}})}).regions.legs.status,'skipped')
  assert.equal(classify({pose:pose({regions:{legs:.44}})}).regions.legs.status,'absent')
})

test('boundary: region apply 0.6 (0.66 applies, 0.54 is a low-confidence skip)',()=>{
  assert.equal(classify({pose:pose({regions:{arms:.66}})}).regions.arms.status,'apply')
  assert.equal(classify({pose:pose({regions:{arms:.54}})}).regions.arms.status,'skipped')
})

test('boundary: region skip 0.35 via visible fraction (0.40 skipped, 0.30 absent)',()=>{
  // Feet: 6 landmarks. Half visible at 0.8 → 0.40; half at 0.6 → 0.30.
  const half=v=>({27:v,28:v,29:v,30:.1,31:.1,32:.1})
  const at=v=>classify({pose:pose({conf:half(v)})}).regions.feet
  assert.deepEqual(at(.8),{confidence:.4,status:'skipped'})
  assert.deepEqual(at(.6),{confidence:.3,status:'absent'})
})

test('boundary: the torso needs three of shoulders and hips',()=>{
  const two=classify({pose:pose({conf:{23:.1,24:.1}}),face:fullBodyFace()})
  assert.equal(two.regions.torso.status,'absent')
  // Shoulders + arms without hips: the head-and-shoulders route, not a torso view.
  assert.deepEqual(two.view,{angle:'Front',confidence:.75,width:null,upper:true})
  const three=classify({pose:pose({conf:{24:.1}}),face:fullBodyFace()})
  assert.equal(three.regions.torso.status,'apply')
  assert.equal(three.view.angle,'Front')
})


test('boundary: face yaw bands 20° and 55°, with the profile side',()=>{
  const band=yaw=>{const f=classify({face:face({yaw})}).face;return [f.band,f.side]}
  assert.deepEqual(band(15),['front',null])
  assert.deepEqual(band(23),['three-quarter',null])
  assert.deepEqual(band(-50),['three-quarter',null])
  assert.deepEqual(band(60),['profile','Right'])
  assert.deepEqual(band(-60),['profile','Left'])
})

test('boundary: side width 0.35 (0.28 Side, 0.42 Front) when no face contradicts it',()=>{
  const profile={...face({height:.08,cy:.42,yaw:70}),crop:{x:0,y:.42,side:.2}}
  assert.equal(classify({pose:pose({width:.28}),face:profile}).view.angle,'Side')
  assert.equal(classify({pose:pose({width:-.28})}).view.angle,'Side')
  assert.equal(classify({pose:pose({width:.42}),face:fullBodyFace()}).view.angle,'Front')
})

test('narrow shoulders with a front or three-quarter face are a turned body, not a side view',()=>{
  const turned=yaw=>({...face({height:.08,cy:.42,yaw}),crop:{x:0,y:.42,side:.2}})
  assert.deepEqual(classify({pose:pose({width:.28}),face:turned(0)}).view,{angle:'Front',confidence:.9,width:.28})
  assert.deepEqual(classify({pose:pose({width:.28}),face:turned(-30)}).view,{angle:'Front',confidence:.9,width:.28})
  assert.equal(classify({pose:pose({width:.28}),face:turned(-60)}).view.angle,'Side')
})

test('boundary: Front needs nose ≥ 0.6 (0.66 Front, 0.54 ambiguous)',()=>{
  assert.equal(classify({pose:pose({conf:{0:.66}}),face:fullBodyFace()}).view.angle,'Front')
  assert.equal(classify({pose:pose({conf:{0:.54}}),face:fullBodyFace()}).view.angle,'ambiguous')
})

test('Back: reversed shoulders and no face hit; pose nose/eye visibility is ignored',()=>{
  const back=conf=>classify({pose:pose({view:'back',conf})}).view.angle
  // Real back views report nose/eyes near 0.99 (see the real-data fixture).
  assert.equal(back({0:.99,2:.99,5:.99}),'Back')
  assert.equal(back({0:.2,2:.2,5:.2}),'Back')
  // A face hit vetoes Back.
  assert.equal(classify({pose:pose({view:'back'}),face:fullBodyFace()}).view.angle,'ambiguous')
})

test('yaw falls back to landmark geometry without a matrix, and a mirrored retry flips the matrix sign',()=>{
  const band=f=>classify({face:f}).face
  assert.deepEqual([band(face({yaw:15,matrix:false})).band,band(face({yaw:23,matrix:false})).band,band(face({yaw:-60,matrix:false})).side],
    ['front','three-quarter','Left'])
  // Matrix wins over the landmarks when both are present.
  const both=face({yaw:30})
  both.matrix=face({yaw:10}).matrix
  assert.equal(band(both).band,'front')
  assert.deepEqual([band(face({yaw:-60,retry:true})).side,band(face({yaw:60,retry:true})).side],['Left','Right'])
})

test('plan: face-only close-up fits face shape only',()=>{
  const p=planMatch(classify({face:face()}))
  assert.deepEqual(p.steps,[{region:'face',face:true,angle:'Front',scope:'face',mouthAware:true},{region:'appearance',mode:'all'},{region:'mouthState'},{region:'mouth'},{region:'nose'},{region:'hair'}])
  assert.deepEqual(p.allowedPaths,['head','angles.head','look','look.hairColor','look.hair','look.groom','look.showHair','look.head','look.shade','attachments.groom'])
  assert.deepEqual(p.deniedPaths,[])
  assert.deepEqual(p.notes,[])
  // Momentum bodies have no MetaHuman face: hair colour only.
  assert.deepEqual(planMatch(classify({face:face()}),{engine:'momentum'}).steps.map(s=>s.region),['face','hair'])
})

test('plan: a profile close-up fits the matching face board angle',()=>{
  assert.equal(planMatch(classify({face:face({yaw:-60})})).steps.find(s=>s.region==='face').angle,'Left')
  assert.deepEqual(planMatch(classify({face:face({yaw:30})})).notes,['Face shape skipped (turned 30°)'])
})

test('plan: full-body Front fits body + pose with every limb allowed',()=>{
  const p=planMatch(classify({pose:pose(),face:fullBodyFace()}))
  assert.deepEqual(p.steps,[{region:'body',face:false,angle:'Front',scope:'both'}])
  for(const path of ['targets','fitTargets','detail','pose','angles.thigh_l','angles.upperarm_r','angles.head','angles.foot_l'])
    assert.ok(p.allowedPaths.includes(path),path)
  assert.deepEqual(p.notes,['Face shape skipped (needs a close-up)'])
  // 0-16 and 23-32; hand points 17-22 belong to no slice-1 region.
  assert.equal(p.visibleJoints.size,27)
  assert.ok(!p.visibleJoints.has(17)&&p.visibleJoints.has(16)&&p.visibleJoints.has(23))
})

test('plan: Back view goes to the body fitter',()=>{
  const p=planMatch(classify({pose:pose({view:'back'})}))
  assert.deepEqual(p.steps,[{region:'body',face:false,angle:'Back',scope:'both'}])
})

test('plan: hidden legs → pose only, no stance, no leg joints, no shape',()=>{
  const p=planMatch(classify({pose:pose({regions:{legs:.1,feet:.1},conf:{23:.9,24:.9}}),face:fullBodyFace()}))
  assert.deepEqual(p.steps,[{region:'body',face:false,angle:'Front',scope:'pose'}])
  for(const path of ['targets','pose','detail','angles.thigh_l','angles.calf_r','angles.foot_l'])
    assert.ok(!p.allowedPaths.includes(path),path)
  assert.ok(p.allowedPaths.includes('angles.upperarm_l'))
  assert.ok(!p.visibleJoints.has(25)&&!p.visibleJoints.has(27)&&p.visibleJoints.has(13))
})

test('plan: rigged or fixed characters report identity locked instead of a silent no-op',()=>{
  const rigged=planMatch(classify({face:face()}),{locked:true})
  // Expression and colour are not identity; shape is.
  assert.deepEqual(rigged.steps,[{region:'appearance',mode:'skin'},{region:'hair'}])
  assert.deepEqual(rigged.allowedPaths,['look','look.hairColor','look.hair','look.groom','look.showHair','look.head','look.shade','attachments.groom'])
  assert.deepEqual(rigged.notes,['Identity locked'])
  const fixed=planMatch(classify({pose:pose(),face:fullBodyFace()}),{fixed:true})
  assert.equal(fixed.steps[0].scope,'pose')
  assert.ok(!fixed.allowedPaths.includes('targets'))
  assert.ok(fixed.notes.includes('Identity locked'))
})

test('plan: ambiguous view and low-confidence regions are skipped with a reason',()=>{
  const p=planMatch(classify({pose:pose({regions:{arms:.54},conf:{0:.4}}),face:null}))
  assert.deepEqual(p.steps,[])
  assert.deepEqual(p.notes,['Arms skipped (low confidence)','Body skipped (view unclear)'])
})

test('plan: momentum bodies use numeric pose ids',()=>{
  const p=planMatch(classify({pose:pose(),face:fullBodyFace()}),{engine:'momentum'})
  assert.ok(p.allowedPaths.includes('angles.51')&&p.allowedPaths.includes('angles.34'))
  assert.ok(!p.allowedPaths.includes('angles.thigh_l'))
})
