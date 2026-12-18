// Arm fits that generalise (pose measure, scripts/qa/match-eval/pose.js):
// A. one arm is fitted when the other is hidden (classify.js partialArms);
// B. a full-body photo seeds each arm after the stance (fit-body.js).
// The rig tests need the local character packages and Epic runtime, like
// upper-body-fit.test.mjs.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Vector3} from 'three'
import {classify,partialArms,APPLY} from '../../src/app/match-image/classify.js'
import {planMatch} from '../../src/app/match-image/plan.js'
import {evalRow} from './fixtures/match-eval-regions.mjs'
import {pose,fullBodyFace} from './fixtures/match-image.mjs'

// ---- A: plan ----
test('A: real full-length photo with the right arm hidden (blondefull): the left arm is fitted, the right stays',()=>{
  // Pose confidences: left elbow .999 / wrist .995, right elbow .164 / wrist .237.
  const c=classify(evalRow('blondefull'))
  assert.equal(c.regions.arms.status,'skipped')
  assert.deepEqual(c.arms,{l:[13,15]})
  const p=planMatch(c)
  assert.ok(p.visibleJoints.has(13)&&p.visibleJoints.has(15))
  assert.ok(!p.visibleJoints.has(14)&&!p.visibleJoints.has(16))
  for(const path of ['angles.upperarm_l','angles.lowerarm_l','angles.hand_l'])assert.ok(p.allowedPaths.includes(path),path)
  for(const path of ['angles.upperarm_r','angles.lowerarm_r','angles.hand_r','pose'])assert.ok(!p.allowedPaths.includes(path),path)
  assert.ok(p.notes.includes('Arms partly visible · fitted left arm'),p.notes.join(' | '))
  assert.ok(!p.notes.includes('Arms skipped (low confidence)'))
})

const points=conf=>pose({regions:{arms:.2},conf}).points
test('A: each joint counts at APPLY, down the chain (shoulder → elbow → wrist)',()=>{
  assert.equal(APPLY,.6)
  const arms={status:'skipped'}
  // Elbow at the boundary: .6 counts, .59 does not.
  assert.deepEqual(partialArms(points({13:.6,15:.1,14:.1,16:.1}),arms),{l:[13]})
  assert.equal(partialArms(points({13:.59,15:.99,14:.1,16:.1}),arms),null)
  // A wrist without its elbow does not count; a wrist with it does.
  assert.equal(partialArms(points({13:.1,15:.99,14:.1,16:.1}),arms),null)
  assert.deepEqual(partialArms(points({13:.1,15:.1,14:.9,16:.6}),arms),{r:[14,16]})
  // The shoulder is part of the chain.
  assert.equal(partialArms(points({11:.59,13:.9,15:.9,14:.1,16:.1}),arms),null)
  // An applied arms region needs no partial list (every arm joint seen).
  assert.equal(partialArms(points({13:.9,15:.9,14:.9,16:.9}),{status:'apply'}),null)
})

test('A: upper arm only when the wrist is hidden; no partial arms without a torso or on Momentum',()=>{
  const c=classify({pose:{points:points({13:.9,15:.2,14:.9,16:.2})},face:fullBodyFace()})
  assert.deepEqual(c.arms,{l:[13],r:[14]})
  const p=planMatch(c)
  assert.ok(p.allowedPaths.includes('angles.upperarm_l')&&p.allowedPaths.includes('angles.upperarm_r'))
  assert.ok(!p.allowedPaths.includes('angles.lowerarm_l')&&!p.allowedPaths.includes('angles.hand_r'))
  assert.ok(p.notes.includes('Arms partly visible · fitted left upper arm and right upper arm'),p.notes.join(' | '))
  const m=planMatch(c,{engine:'momentum'})
  assert.ok(!m.visibleJoints.has(13)&&m.notes.includes('Arms skipped (low confidence)'))
  // Shoulders and the left arm seen, hips hidden: no torso, so nothing to fit the arm against.
  const noTorso=classify({pose:pose({regions:{arms:.2},conf:{11:.9,12:.9,13:.9,15:.9,14:.1,16:.1,23:.1,24:.1}}),face:fullBodyFace()})
  assert.deepEqual(noTorso.arms,{l:[13,15]})
  assert.notEqual(noTorso.regions.torso.status,'apply')
  const q=planMatch(noTorso)
  assert.ok(!q.visibleJoints.has(13)&&!q.notes.some(n=>n.startsWith('Arms partly visible')),q.notes.join(' | '))
})

// ---- Rig tests ----
const {rig}=await import('../../scripts/qa/shape.mjs')
const {calculate,project,faceSettings}=await import('../../src/app/models.js')
const {cameraForReference}=await import('../../src/app/reference-camera.js')
const {cameraDefaults}=await import('../../src/app/reference-data.js')
const {createView}=await import('../../src/app/auto-align/features.js')
const {fitBody}=await import('../../src/app/auto-align/fit-body.js')
const {petiteCard}=await import('../../src/survey/petite-fit.js')
const body=await rig()
const model=s=>calculate(body,s)
const petite=()=>petiteCard({...project('asian'),head:faceSettings()})
const ctx=()=>({body,fitIdentity:(_,s)=>model(s),bounds:body.native.ranges(petite().ranges),poseMirror:true,
  stage:{figure:{group:{position:new Vector3()},geometry:{boundingBox:{max:{y:1.69}}}}}})
// Full-length frame: 1.9 m tall from -0.1 m. hide: pose keys reported hidden.
function photo(m,{height=1.9,y=-.1,hide=[]}={}){
  const camera=cameraForReference()('Front',cameraDefaults,1000,1000,1000,500,500)
  const pixel=(array,id)=>{
    const v=new Vector3().fromArray(array,id*3).project(camera)
    return {x:v.x/2/height,y:(v.y/2-y)/height-.5,confidence:1}
  }
  const points=Array.from({length:33},()=>({x:0,y:0,confidence:0}))
  for(const [k,name] of [[11,'upperarm'],[13,'lowerarm'],[15,'hand'],[23,'thigh'],[25,'calf'],[27,'foot']])
    for(const [i,side] of ['_l','_r'].entries())points[k+i]=pixel(m.joints,body.jointNames.indexOf(name+side))
  points[0]={...pixel(m.joints,body.jointNames.indexOf('head')),confidence:1}
  for(const k of hide)points[k]={...points[k],confidence:.1}
  // Silhouette mask, as the segmenter gives (upper-body-fit.test.mjs).
  const n=400,mask=new Uint8Array(n*n)
  const xy=Array.from({length:m.positions.length/3},(_,i)=>{const {x,y}=pixel(m.positions,i);return [(x+.5)*n-.5,(y+.5)*n-.5]})
  const t=body.triangles
  for(let i=0;i<t.length;i+=3){
    const [a,b]=xy[t[i]],[c,d]=xy[t[i+1]],[e,f]=xy[t[i+2]]
    const det=(d-f)*(a-e)+(e-c)*(b-f)
    if(!det)continue
    for(let j=Math.max(0,Math.ceil(Math.min(b,d,f)));j<=Math.min(n-1,Math.max(b,d,f));j++)
      for(let k=Math.max(0,Math.ceil(Math.min(a,c,e)));k<=Math.min(n-1,Math.max(a,c,e));k++){
        const u=((d-f)*(k-e)+(e-c)*(j-f))/det,v=((f-b)*(k-e)+(a-e)*(j-f))/det
        if(u>=0&&v>=0&&u+v<=1)mask[j*n+k]=1
      }
  }
  const inside=(x,y)=>Math.max(Math.abs(x),Math.abs(y))>=.5?null:!!mask[Math.floor((y+.5)*n)*n+Math.floor((x+.5)*n)]
  return {points,ratio:1,inside}
}
const item=()=>({name:'p',height:1.9,x:0,y:-.1,flip:false})
const deg=(a,b)=>Math.atan2(b.y-a.y,b.x-a.x)*180/Math.PI
// Image direction error (degrees) of a limb between two detections.
function limbError(p,q,a,b){const d=deg(p[a],p[b])-deg(q[a],q[b]);return Math.abs(((d%360)+540)%360-180)}

test('A: one arm hidden by the body: the visible arm is lowered from the T-stance, the hidden one is not moved',async()=>{
  // The photo: left arm hanging, right arm hidden (behind the back).
  const target={...petite(),angles:{upperarm_l:[0,78,-8],lowerarm_l:[0,0,-20]}}
  const detection=photo(model(target),{hide:[14,16]})
  const c=classify({pose:detection,face:fullBodyFace()})
  assert.equal(c.regions.arms.status,'skipped')
  const plan=planMatch(c)
  const view=createView(ctx(),{angle:'Front',item},detection,false,'pose')
  const start=petite()
  const {state}=await fitBody(ctx(),start,[view],['pose'],async()=>{},{visibleJoints:plan.visibleJoints})
  const fitted=photo(model(state))
  const e0=limbError(photo(model(start)).points,detection.points,11,13),e1=limbError(fitted.points,detection.points,11,13)
  assert.ok(e0>45&&e1<15,'left upper arm '+e0.toFixed(1)+' → '+e1.toFixed(1))
  assert.deepEqual(state.angles.upperarm_r??[0,0,0],start.angles.upperarm_r??[0,0,0])
  assert.deepEqual(state.angles.lowerarm_r??[0,0,0],start.angles.lowerarm_r??[0,0,0])
})

test('B: full-length photo, one arm hanging and one forearm raised: both arms leave the T-stance',async()=>{
  // As eval row david: left arm hanging, right forearm raised towards the shoulder.
  const target={...petite(),angles:{upperarm_l:[0,80,-8],upperarm_r:[0,70,-10],lowerarm_r:[0,0,-120]}}
  const detection=photo(model(target))
  const plan=planMatch(classify({pose:detection,face:fullBodyFace()}))
  assert.equal(plan.steps[0].scope,'both')
  const view=createView(ctx(),{angle:'Front',item},detection,false,'pose')
  const {state}=await fitBody(ctx(),petite(),[view],['pose'],async()=>{},{visibleJoints:plan.visibleJoints})
  const fitted=photo(model(state)).points
  const errors=[[11,13],[13,15],[12,14],[14,16]].map(([a,b])=>+limbError(fitted,detection.points,a,b).toFixed(1))
  assert.ok(errors.every(e=>e<20),'limb errors '+errors.join(', '))
})

test('B is photo-only: the Reference board (no visibleJoints) keeps its stance-only seed',async()=>{
  // The same photo as above, fitted as a Reference board does (no visibleJoints): the
  // raised forearm is still missed, exactly as before this change.
  const target={...petite(),angles:{upperarm_l:[0,80,-8],upperarm_r:[0,70,-10],lowerarm_r:[0,0,-120]}}
  const detection=photo(model(target))
  const view=createView(ctx(),{angle:'Front',item},detection,false,'pose')
  const {state}=await fitBody(ctx(),petite(),[view],['pose'],async()=>{})
  const e=limbError(photo(model(state)).points,detection.points,14,16)
  assert.ok(e>90,'right forearm '+e.toFixed(1))
})

test('B: full-length photo, hands on hips (elbows out, forearms folded back in): both arms reach it',async()=>{
  // As eval row p_hips1. On this rig akimbo is about +90° of upper-arm twist with the
  // elbow flexed, past the old ±60° twist seeds.
  const target={...petite(),angles:{upperarm_l:[90,40,0],lowerarm_l:[0,0,-110],upperarm_r:[90,40,0],lowerarm_r:[0,0,-110]}}
  const detection=photo(model(target))
  const plan=planMatch(classify({pose:detection,face:fullBodyFace()}))
  const view=createView(ctx(),{angle:'Front',item},detection,false,'pose')
  const {state}=await fitBody(ctx(),petite(),[view],['pose'],async()=>{},{visibleJoints:plan.visibleJoints})
  const fitted=photo(model(state)).points
  const errors=[[11,13],[13,15],[12,14],[14,16]].map(([a,b])=>+limbError(fitted,detection.points,a,b).toFixed(1))
  assert.ok(errors.every(e=>e<20),'limb errors '+errors.join(', '))
})
