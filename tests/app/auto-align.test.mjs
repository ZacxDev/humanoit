import {test} from 'node:test'
import assert from 'node:assert/strict'
import {register,meshSpan,maskSpan,section} from '../../src/app/auto-align/geometry.js'
import {solve} from '../../src/app/auto-align/solve.js'
import {bodyControls,poseControls,handDepth,torsoFront} from '../../src/app/auto-align/controls.js'
import {validateReference} from '../../src/app/reference-data.js'
import {faceMarks,outlineWeights} from '../../src/app/auto-align/features.js'

const near=(x,y)=>assert.ok(Math.abs(x-y)<1e-6,x+' vs '+y)
test('registers the face about centre and body about bottom, including signed roll',()=>{
  for(const face of [false,true]){
    const t=face?.21:0,c=Math.cos(t),s=Math.sin(t)
    const rows=[[-.2,.32],[.25,.21],[.02,-.43]].map(([x,y])=>({
      photo:{x,y},model:{x:.1+2*(x*c-y*s),y:.7+2*(x*s+y*c)},weight:1
    }))
    const {placement,transform}=register(rows,face)
    validateReference({...placement,name:'test',flip:true})
    near(placement.height,2);near(placement.x,.1);near(placement.y,face?.7:-.3)
    near(placement.rotation??0,-t*180/Math.PI)
    for(const {photo,model} of rows){
      near(transform(photo).x,model.x);near(transform(photo).y,model.y)
    }
  }
  assert.throws(()=>register([{photo:{x:1,y:0},model:{x:1,y:1},weight:1}],false))
})
test('cuts only the connected silhouette and rejects a clipped photo edge',()=>{
  const line=section({x:0,y:1},{x:0,y:-1},.5)
  const xy=[-.2,-.5,.2,-.5,.2,.5,-.2,.5,.4,-.5,.6,-.5,.6,.5,.4,.5]
  const span=meshSpan(line,xy,[0,1,2,0,2,3,4,5,6,4,6,7])
  near(span.width,.4)
  near(maskSpan(line,x=>Math.abs(x)<.2001),.400625)
  assert.equal(maskSpan(line,x=>x<-.1?null:Math.abs(x)<.2),undefined)
})
test('the fit recovers coupled slider responses, respects limits and rejects unsafe steps',async()=>{
  const controls={params:[{lo:-25,hi:25},{lo:-25,hi:25}],change:x=>x,iterations:5,quantum:.1,probe:2,penalty:.0001}
  const evaluate=([x,y])=>({residual:[x+y-20,x-y-10]})
  const go=()=>solve(controls,evaluate,()=>{})
  const a=await go()
  assert(a.end<a.start/1000);near(a.state[0],15);near(a.state[1],5)
  controls.params[0].hi=8
  assert.equal((await go()).state[0],8)
  controls.valid=()=>false
  assert.equal((await go()).changed,0)
})
test('keeps pins, excludes height and hidden limbs, and respects mirror edits',()=>{
  const ctx={body:{controls:[0,1,4,6,7].map(id=>({id})),jointNames:[]},
    bounds:Array.from({length:10},()=>({min:30,max:220})),fitIdentity:()=>({joints:[]}),poseMirror:true}
  const state={engine:'epic',targets:{4:63},angles:{upperarm_r:[2,0,0]}}
  const views=[{marks:[{key:13}],spans:[{region:'torso0.18'},{region:'torso0.5'}]}]
  const body=bodyControls(ctx,state,{values:[170,92,0,0,63,0,79,99]},views)
  assert.deepEqual(body.params.map(p=>p.id),[1])
  assert.equal(body.change([1]).targets[4],63)
  const pose=poseControls(ctx,state,views)
  assert.deepEqual(pose.change([1,0,0]).angles,{upperarm_l:[1,0,0],upperarm_r:[3,0,0]})
  assert.equal(state.angles.upperarm_r[0],2)
})
test('a visible-joint filter keeps a detected but hidden leg out of the pose fit',()=>{
  const ctx={body:{controls:[],jointNames:[]},bounds:[],fitIdentity:()=>({joints:[]}),poseMirror:true}
  const state={engine:'epic',targets:{},angles:{}}
  const views=[{angle:'Front',marks:[{key:13},{key:25}],spans:[]}]
  assert.equal(poseControls(ctx,state,views).params.length,6)
  const pose=poseControls(ctx,state,views,undefined,new Set([13]))
  assert.equal(pose.params.length,3)
  // A photo fit (visibleJoints given) never couples the arms, even with mirrored edits on.
  assert.deepEqual(Object.keys(pose.change([1,0,0]).angles),['upperarm_l'])
  assert.deepEqual(Object.keys(poseControls(ctx,state,views).change([1,0,0]).angles),['upperarm_l','upperarm_r'])
})
test('a posed mouth scales lip, chin and lower-jaw landmarks in the face fit; the rest keep their weight',()=>{
  const body={head:{mirrorVertex:id=>id+100000}}
  const points=Array.from({length:478},()=>({x:0,y:0,confidence:1}))
  const byIndex=rows=>Object.fromEntries(rows.map(r=>[r.index+(r.id>=100000?'m':''),r.weight]))
  const full=byIndex(faceMarks(body,'Front',{points}))
  const half=byIndex(faceMarks(body,'Front',{points},.5))
  for(const [k,w] of Object.entries(full)){
    const mouth=[61,291,0,13,14,17,175,152,136,365,148,377].includes(parseInt(k))
    assert.equal(half[k],mouth?w*.5:w,k)
  }
  // At zero the mouth rows are dropped, not kept at weight 0.
  const none=faceMarks(body,'Front',{points},0)
  assert.equal(none.length,Object.keys(full).length-Object.keys(full).filter(k=>[61,291,0,13,14,17,175,152,136,365,148,377].includes(parseInt(k))).length)
  assert.ok(none.every(r=>r.weight>0))
})
test('photo fits bound the arms anatomically; the Reference board keeps its wide limits',()=>{
  const ctx={body:{controls:[],jointNames:[]},bounds:[],fitIdentity:()=>({joints:[]}),poseMirror:false}
  const state={engine:'epic',targets:{},angles:{}}
  const views=[{angle:'Front',marks:[{key:13},{key:15}],spans:[]}]
  const bounds=c=>c.params.map(p=>[p.lo,p.hi])
  // upperarm x3 then lowerarm x3.
  assert.deepEqual(bounds(poseControls(ctx,state,views)),[[-95,95],[-95,95],[-95,95],[-80,80],[-80,80],[-80,80]])
  assert.deepEqual(bounds(poseControls(ctx,state,views,undefined,new Set([13,15]))),
    [[-95,95],[-95,95],[-90,20],[-80,80],[-15,15],[-80,5]])
})
test('hand depth: a hand behind the torso surface and inside its width is penalised, nowhere else',()=>{
  const ctx={body:{jointNames:['hand_l','hand_r']}}
  const front=torsoFront({positions:[0,1.2,.15, .05,1.2,.12, 0,1.0,.1, .3,1.2,.4]})
  assert.equal(front(1.21),.15)   // the |x|>=.12 vertex is not torso
  const m=(l,r)=>({joints:[...l,...r]})
  assert.deepEqual(handDepth(ctx,m([.05,1.2,-.1],[-.1,1.2,.25]),front,['_l','_r']).map(v=>+v.toFixed(3)),[112,0])
  assert.deepEqual(handDepth(ctx,m([.2,1.2,-.3],[0,1.6,-.3]),front,['_l','_r']),[0,0])
})
test('photo pose controls carry the hand-depth prior for the fitted arms',()=>{
  const torso={positions:new Float32Array([0,1.2,.15]),joints:[]}
  const ctx={body:{controls:[],jointNames:['hand_l','hand_r']},bounds:[],fitIdentity:()=>torso,poseMirror:true}
  const views=[{angle:'Front',marks:[{key:13},{key:14}],spans:[]}]
  const c=poseControls(ctx,{engine:'epic',targets:{},angles:{}},views,undefined,new Set([13,14]))
  assert.deepEqual(c.prior({joints:[.05,1.2,-.1,-.05,1.2,.3]}).map(v=>+v.toFixed(3)),[112,0])
  assert.deepEqual(poseControls(ctx,{engine:'epic',targets:{},angles:{}},views).prior({joints:[.05,1.2,-.1,-.05,1.2,.3]}),[])
})
test('front outline: only samples below the mouth corners take the mouth weight',()=>{
  const points=[];points[61]={x:-.1,y:-.2,confidence:1};points[291]={x:.1,y:-.22,confidence:1}
  const samples=[{y:.05},{y:-.205},{y:-.215},{y:-.25},{y:-.4}]
  assert.deepEqual(outlineWeights('Front',samples,points,.25),[1,1,.25,.25,.25])
  assert.equal(outlineWeights('Front',samples,points,1),null)
  assert.equal(outlineWeights('Left',samples,points,.25),null)
  assert.equal(outlineWeights('Front',samples,[],.25),null)
})
