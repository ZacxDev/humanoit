// Head-and-shoulders photo → upper-body pose fit with the REAL Epic rig.
// Needs the local character packages and Epic runtime, like body-fit.test.mjs.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Vector3} from 'three'
import {rig} from '../../scripts/qa/shape.mjs'
import {calculate,project,faceSettings} from '../../src/app/models.js'
import {cameraForReference} from '../../src/app/reference-camera.js'
import {cameraDefaults} from '../../src/app/reference-data.js'
import {createView} from '../../src/app/auto-align/features.js'
import {fitBody} from '../../src/app/auto-align/fit-body.js'
import {seedArms,torsoFront,poseControls} from '../../src/app/auto-align/controls.js'
import {petiteCard} from '../../src/survey/petite-fit.js'
import {classify} from '../../src/app/match-image/classify.js'
import {planMatch} from '../../src/app/match-image/plan.js'
import {pose,face} from './fixtures/match-image.mjs'

const body=await rig()
const model=s=>calculate(body,s)
// A new Petite project: the Fitted T stance ('asianFitted'), as in the editor.
const petite=()=>petiteCard({...project('asian'),head:faceSettings()})
const ctx=mirror=>({body,fitIdentity:(_,s)=>model(s),bounds:body.native.ranges(petite().ranges),poseMirror:mirror,
  stage:{figure:{group:{position:new Vector3()},geometry:{boundingBox:{max:{y:1.69}}}}}})
// The photo frames head and shoulders: 0.62 m tall from 0.98 m, hips and
// hanging hands below the edge.
const height=.62,y=.98
function photo(m){
  const camera=cameraForReference()('Front',cameraDefaults,1000,1000,1000,500,500)
  const pixel=(array,id)=>{
    const v=new Vector3().fromArray(array,id*3).project(camera)
    return {x:v.x/2/height,y:(v.y/2-y)/height-.5,confidence:1}
  }
  const points=Array.from({length:33},()=>({x:0,y:0,confidence:0}))
  for(const [k,name] of [[11,'upperarm'],[13,'lowerarm'],[15,'hand'],[23,'thigh'],[25,'calf'],[27,'foot']])
    for(const [i,side] of ['_l','_r'].entries())points[k+i]=pixel(m.joints,body.jointNames.indexOf(name+side))
  for(const p of points)if(Math.abs(p.x)>=.5||Math.abs(p.y)>=.5)p.confidence=0
  const n=500,mask=new Uint8Array(n*n)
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
const joint=(m,name)=>new Vector3().fromArray(m.joints,3*body.jointNames.indexOf(name))
// What the plan passes for a head-and-shoulders photo (no hips): head + arms.
const visibleJoints=planMatch(classify({pose:pose({regions:{legs:0,feet:0},conf:{23:0,24:0}}),face:face({height:.27,cy:.3})})).visibleJoints
// Arms lowered and swung slightly forward (axis 2 < 0 is forward).
const target={...petite(),angles:{upperarm_l:[0,72,-20],upperarm_r:[0,72,-20]}}
// The photo's pose: right hand raised to the chest (forearm across the front),
// left arm hanging loosely.
const chest={...petite(),angles:{upperarm_r:[-30,88,-25],lowerarm_r:[0,0,-100],upperarm_l:[0,85,-10]}}
const item=()=>({name:'p',height:1.69,x:0,y:0,flip:false})
// Image-plane error of a joint against its photo landmark, in image heights,
// through the view's own registration.
function error2d(view,s,name,key,points){
  const m=model(s),{placement}=view.measure(m,'photo')
  const q=view.pointFor(m)(m.joints,body.jointNames.indexOf(name)),p=points[key]
  return Math.hypot(q.x-(placement.x+p.x*placement.height),q.y-(placement.y+(p.y+.5)*placement.height))/placement.height
}
// Depth of a hand in front of the start model's torso surface (m).
function ahead(start,s,name){
  const front=torsoFront(model(start)),h=joint(model(s),name).clone()
  return h.z-front(h.y)
}

for(const mirror of [true,false])test('head-and-shoulders photo lowers the visible arms from the Fitted T (mirror '+mirror+'); hips and legs untouched',async()=>{
  const c=ctx(mirror),start=petite()
  const detection=photo(model(target))
  const seen=detection.points.map((p,i)=>p.confidence?i:null).filter(v=>v!=null)
  assert.ok([11,12,13,14].every(k=>seen.includes(k))&&![23,24,25,26].some(k=>seen.includes(k)),seen.join(','))
  const view=createView(c,{angle:'Front',item},detection,false,'pose')
  const {state,results}=await fitBody(c,start,[view],['pose'],async()=>{},{visibleJoints})
  assert.equal(results[0].mode,'pose')
  assert.ok(results[0].changed>0,'pose unchanged')
  for(const [name,key] of [['lowerarm_l',13],['lowerarm_r',14]]){
    const e0=error2d(view,start,name,key,detection.points),e1=error2d(view,state,name,key,detection.points)
    assert.ok(e0>.1&&e1<e0*.3,name+' '+e0.toFixed(3)+' → '+e1.toFixed(3))
  }
  const moved=Object.keys(state.angles)
  assert.deepEqual(moved.filter(k=>!/^(head|upperarm_[lr]|lowerarm_[lr])$/.test(k)),[],moved.join(','))
  assert.equal(state.pose,start.pose)
})

test('arm seed: moves only visible sides, keeps the stance, and declines without arm evidence',()=>{
  const c=ctx(false),start=petite()
  const view=createView(c,{angle:'Front',item},photo(model(target)),false,'pose')
  const seeded=seedArms(c,start,[view],visibleJoints)
  const keys=Object.keys(seeded.angles)
  assert.ok(keys.includes('upperarm_l')&&keys.includes('upperarm_r'),keys.join(','))
  assert.deepEqual(keys.filter(k=>!/^(upper|lower)arm_[lr]$/.test(k)),[])
  // Never swung back past 20 degrees: depth the photo cannot show.
  assert.ok(keys.filter(k=>k.startsWith('upperarm')).every(k=>seeded.angles[k][2]<=20))
  assert.equal(seeded.pose,start.pose)
  // Right arm not visible and edits not mirrored: the left arm alone.
  const left=seedArms(c,start,[view],new Set([...visibleJoints].filter(k=>k!==14&&k!==16)))
  assert.deepEqual(Object.keys(left.angles).filter(k=>k.endsWith('_r')),[])
  // No arm landmark among the visible joints: unchanged.
  assert.equal(seedArms(c,start,[view],new Set([0,1,2])),start)
})

for(const mirror of [true,false])test('hand raised to the chest ends IN FRONT of the torso at its photo position (mirror '+mirror+')',async()=>{
  const c=ctx(mirror),start=petite()
  assert.ok(ahead(start,chest,'hand_r')>.05,'fixture: the target hand is in front of the chest')
  const detection=photo(model(chest))
  assert.ok(detection.points[16].confidence&&detection.points[14].confidence,'wrist and elbow visible')
  const view=createView(c,{angle:'Front',item},detection,false,'pose')
  const {state}=await fitBody(c,start,[view],['pose'],async()=>{},{visibleJoints})
  const depth=ahead(start,state,'hand_r'),err=error2d(view,state,'hand_r',16,detection.points)
  assert.ok(depth>0,'right hand behind the torso by '+(-depth).toFixed(3)+' m')
  assert.ok(err<.03,'right wrist 2D error '+err.toFixed(3))
  assert.ok(ahead(start,state,'hand_l')>-.02||Math.abs(joint(model(state),'hand_l').x)>=.16,'left hand inside the torso')
  // Photo fits do not couple the arms even when edits are mirrored.
  assert.notDeepEqual(state.angles.upperarm_l,state.angles.upperarm_r)
  assert.deepEqual(Object.keys(state.angles).filter(k=>!/^(head|upperarm_[lr]|lowerarm_[lr])$/.test(k)),[])
})

test('an arm whose wrist is out of frame is not swung forward (shoulders stay square)',async()=>{
  const c=ctx(true),start=petite()
  const detection=photo(model(chest))
  detection.points[15].confidence=0   // the left wrist is out of frame, as in the operator photo
  const view=createView(c,{angle:'Front',item},detection,false,'pose')
  const {state}=await fitBody(c,start,[view],['pose'],async()=>{},{visibleJoints})
  const swing=state.angles.upperarm_l?.[2]??0
  assert.ok(Math.abs(swing)<15,'left upper arm swung '+swing+' deg')
  assert.ok(ahead(start,state,'hand_r')>0)
})

// The photo's hand as the hand landmarker reports it: 21 points, with
// relative depth z (image widths, smaller toward the camera) from the model
// (z is reported by the detector but not used by the fit).
const handJoints={0:'hand',5:'index_01',9:'middle_01',17:'pinky_01',7:'index_03',11:'middle_03',19:'pinky_03'}
function handOf(m,side){
  const camera=cameraForReference()('Front',cameraDefaults,1000,1000,1000,500,500)
  const at=name=>{const j=3*body.jointNames.indexOf(name+side);return new Vector3(m.joints[j],m.joints[j+1],m.joints[j+2])}
  const wrist=at('hand')
  const points=Array.from({length:21},(_,i)=>{
    const p=at(handJoints[i]??'hand'),v=p.clone().project(camera)
    return {x:v.x/2/height,y:(v.y/2-y)/height-.5,z:-(p.z-wrist.z)/height}
  })
  return {side:side==='_l'?'l':'r',score:.99,points}
}
// The operator photo's arrangement: hand flat on the upper chest, fingers
// pointing to the midline (wrist turned), elbow bent ~120 deg, arm hanging.
const onChest={...petite(),angles:{upperarm_r:[-2,84,-5],lowerarm_r:[-4,-7,-119],hand_r:[0,10,66],upperarm_l:[0,85,-10]}}

for(const mirror of [true,false])test('a detected hand flat on the chest is placed ON the chest, fingers to the midline (mirror '+mirror+')',async()=>{
  const c=ctx(mirror),start=petite()
  const target=model(onChest)
  const hand=handOf(target,'_r'),detection={...photo(target),hands:[hand]}
  const front=torsoFront(model(start))
  const knuckle=(s,name)=>{const j=joint(model(s),name+'_r').clone();return {j,ahead:j.z-front(j.y)}}
  assert.ok(Math.abs(knuckle(onChest,'middle_01').ahead)<.06,'fixture: target knuckles rest on the chest')
  const view=createView(c,{angle:'Front',item},detection,false,'pose')
  const {state}=await fitBody(c,start,[view],['pose'],async()=>{},{visibleJoints})
  for(const name of ['index_01','middle_01','pinky_01']){
    const {ahead}=knuckle(state,name)
    assert.ok(ahead>-.02&&ahead<.07,name+' '+ahead.toFixed(3)+' m from the chest surface')
  }
  // Fingers point toward the midline: the middle DIP is medial of its knuckle.
  assert.ok(Math.abs(knuckle(state,'middle_03').j.x)<Math.abs(knuckle(state,'middle_01').j.x),'fingers point outward')
  assert.ok(error2d(view,state,'middle_01_r',9,Object.assign([],{9:hand.points[9]}))<.04)
  assert.deepEqual(Object.keys(state.angles).filter(k=>!/^(head|upperarm_[lr]|lowerarm_[lr]|hand_[lr])$/.test(k)),[])
})

test('hand landmarks: rows only above the score gate; the wrist moves to the hand wrist; the wrist turns',()=>{
  const c=ctx(false)
  const base=photo(model(onChest)),hand=handOf(model(onChest),'_r')
  const marks=d=>createView(c,{angle:'Front',item},d,false,'pose').marks
  const plain=marks(base)
  assert.equal(plain.filter(r=>r.hand).length,0)
  const withHand=marks({...base,hands:[hand]})
  assert.deepEqual(withHand.filter(r=>r.hand).map(r=>r.key).sort(),['hand11r','hand17r','hand19r','hand5r','hand7r','hand9r'])
  assert.deepEqual(withHand.find(r=>r.key===16).photo,{x:hand.points[0].x,y:hand.points[0].y,confidence:.99})
  assert.equal(marks({...base,hands:[{...hand,score:.7}]}).filter(r=>r.hand).length,0)
  // The detected hand also gets a wrist control in the photo fit; the
  // Reference board path (no visibleJoints) does not.
  const view=createView(c,{angle:'Front',item},{...base,hands:[hand]},false,'pose')
  const ids=cs=>cs.params.length
  assert.equal(ids(poseControls(c,petite(),[view],undefined,visibleJoints))-ids(poseControls(c,petite(),[createView(c,{angle:'Front',item},base,false,'pose')],undefined,visibleJoints)),3)
  assert.equal(ids(poseControls(c,petite(),[view]))-ids(poseControls(c,petite(),[createView(c,{angle:'Front',item},base,false,'pose')])),0)
})
