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
import {seedArms} from '../../src/app/auto-align/controls.js'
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
// The photo frames head and shoulders: 0.6 m tall from 1.15 m, hips and
// hands below the edge (on the old code the fit stalled about half-way here).
const height=.6,y=1.15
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
const target={...petite(),angles:{upperarm_l:[0,72,52],upperarm_r:[0,72,52]}}

for(const mirror of [true,false])test('head-and-shoulders photo lowers the visible arms from the Fitted T (mirror '+mirror+'); hips and legs untouched',async()=>{
  const c=ctx(mirror),start=petite()
  const detection=photo(model(target))
  const seen=detection.points.map((p,i)=>p.confidence?i:null).filter(v=>v!=null)
  assert.ok([11,12,13,14].every(k=>seen.includes(k))&&![23,24,25,26].some(k=>seen.includes(k)),seen.join(','))
  const view=createView(c,{angle:'Front',item:()=>({name:'p',height:1.69,x:0,y:0,flip:false})},detection,false,'pose')
  const {state,results}=await fitBody(c,start,[view],['pose'],async()=>{},{visibleJoints})
  assert.equal(results[0].mode,'pose')
  assert.ok(results[0].changed>0,'pose unchanged')
  // calculate() reuses its output buffers: read each model's joints at once.
  const at=(s,name)=>joint(model(s),name).clone()
  for(const name of ['hand_l','hand_r']){
    const g=at(target,name),d0=at(start,name).distanceTo(g),d1=at(state,name).distanceTo(g)
    assert.ok(d0>.2&&d1<d0*.35,name+' '+d0.toFixed(3)+' → '+d1.toFixed(3))
  }
  const moved=Object.keys(state.angles)
  assert.deepEqual(moved.filter(k=>!/^(head|upperarm_[lr]|lowerarm_[lr])$/.test(k)),[],moved.join(','))
  assert.equal(state.pose,start.pose)
})

test('arm seed: moves only visible sides, keeps the stance, and declines without arm evidence',()=>{
  const c=ctx(false),start=petite()
  const view=createView(c,{angle:'Front',item:()=>({name:'p',height:1.69,x:0,y:0,flip:false})},photo(model(target)),false,'pose')
  const seeded=seedArms(c,start,[view],visibleJoints)
  assert.deepEqual(Object.keys(seeded.angles).sort(),['upperarm_l','upperarm_r'])
  assert.equal(seeded.pose,start.pose)
  // Right arm not visible and edits not mirrored: the left arm alone.
  const left=seedArms(c,start,[view],new Set([...visibleJoints].filter(k=>k!==14&&k!==16)))
  assert.deepEqual(Object.keys(left.angles),['upperarm_l'])
  // No arm landmark among the visible joints: unchanged.
  assert.equal(seedArms(c,start,[view],new Set([0,1,2])),start)
})
