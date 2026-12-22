import {test} from 'node:test'
import assert from 'node:assert/strict'
import {crossedFingers} from '../../src/app/auto-align/drawing-intersections.js'
import {handProfile} from '../../src/app/auto-align/drawing-hand-profile.js'
import {profileMask,facingMask} from '../../src/app/auto-align/drawing-hand-mask.js'
import {outerTip,profileTargets} from '../../src/app/auto-align/drawing-hand-detail.js'
import {handTrace,refineHands,fitSideArms} from '../../src/app/auto-align/drawing-hands.js'

// A synthetic 2 m figure. The thumb is a separate run only between
// the fingertip and web space, below the wrist. The torso stays central.
function drawing(sign,gap=.01){
  return {cuts(t){
    const y=2*t
    const runs=[[-.15,.15]]
    if(y>=.82)runs.push([.3,.35])
    if(y>=.88&&y<=.94&&gap)runs.push([.28-gap,.30-gap])
    return runs.map(([a,b])=>sign===1?[a,b]:[-b,-a])
  }}
}

test('traces the wrist and visible thumb on both sides without including the hip',()=>{
  const trace=handTrace(drawing(1),1,2,.31,1)
  assert.deepEqual(trace,handTrace(drawing(-1),-1,2,.31,1))
  assert.ok(Math.abs(trace.tip-.82)<=trace.step)
  assert.ok(Math.abs(trace.thumb-.88)<=trace.step)
  assert.ok(trace.rows.every(r=>r.lo>.25&&r.hi===.35))
  assert.ok(trace.rows.some(r=>r.thumb===.29&&r.finger===.30))
})

test('rejects a missing, subpixel, or interrupted thumb observation',()=>{
  assert.equal(handTrace(drawing(1,0),1,2,.31,1),undefined)
  assert.equal(handTrace(drawing(1,.001),1,2,.31,1),undefined)
  const interrupted={cuts:t=>t>.48&&t<.49?[]:drawing(1).cuts(t)}
  assert.equal(handTrace(interrupted,1,2,.31,1),undefined)
})

test('profile overlap and hidden thumbs cannot drive hand pose',async()=>{
  const state={angles:{hand_l:[18,1,2]},digits:{left:{thumbBase:10},right:{}}}
  const ctx={body:{jointNames:['hand_l','hand_r']},fitIdentity:()=>({
    positions:[0,0,0,0,2,0],joints:[.31,1,0,-.31,1,0]
  })}
  const views=[{angle:'Front',...drawing(1,0)},{angle:'Side',side:true,cuts:()=>assert.fail('profile queried')}]
  assert.equal(await refineHands(ctx,state,views,()=>{}),state)
})

test('finite differences move the projected digits without overwriting a thumb edit',async()=>{
  const state={angles:{hand_l:[0,0,0],hand_r:[0,0,0]},digits:{left:{thumbBase:10},right:{}}}
  const original=structuredClone(state)
  const body={jointNames:['hand_l','hand_r','thumb_03_l'],anchor:[],triangles:[],
    topology:{offsets:Array(20).fill(0),neighbors:[]},offsets:[0],jointIds:[],weights:[]}
  const xyz=[]
  // Independent rectangles for the wrist, four fingers and thumb.
  function box(lo,hi,y0,y1,owner){
    const start=xyz.length/3
    for(const y of [y0,y1])for(const x of [lo,hi]){
      xyz.push(x,y,0)
      body.anchor.push(.42,1,0)
      body.offsets.push(body.offsets.length)
      body.jointIds.push(owner)
      body.weights.push(1)
    }
    for(const i of [0,2,1,2,3,1])body.triangles.push(start+i)
  }
  box(.3,.35,.94,1.1,0)
  box(.31,.35,.82,.94,0)
  box(.27,.29,.88,.94,2)
  const ctx={body,fitIdentity(_,s){
    const positions=[...xyz,0,2,0]
    // Turning the wrist exposes the inside edge of the index finger.
    for(const i of [12,18])positions[i]-=s.angles.hand_l[0]*.001
    return {positions,joints:[.31,1,0,-.31,1,0]}
  }}
  const front={...drawing(1),angle:'Front',score:m=>1-Math.abs(m.positions[12]-.3)}
  const fit=await refineHands(ctx,state,[front],()=>{})
  assert.deepEqual(state,original)
  assert.equal(fit.digits.left.thumbBase,10)
  assert.equal(fit.digits.thumbBase,undefined)
  assert.deepEqual(fit.angles.hand_l,fit.angles.hand_r)
  assert.ok(front.score(ctx.fitIdentity(false,fit))>front.score(ctx.fitIdentity(false,state)))
  // A calibrated lens and the corresponding shift in the drawing
  // must agree on the same wrist and projected finger edge.
  const lens={...front,camera:{},origin:{x:0,y:0},
    pointFor:()=>(p,i)=>({x:p[3*i]+.025,y:p[3*i+1]+.03}),
    cuts:t=>front.cuts(t-.015).map(run=>run.map(x=>x+.025))}
  const projected=await refineHands(ctx,state,[lens],()=>{})
  assert.ok(Math.abs(projected.angles.hand_l[0]-fit.angles.hand_l[0])<.75)
  const side={side:true,angle:'Side',score:m=>m.positions[12]}
  assert.equal(await refineHands(ctx,state,[front,side],()=>{}),state)
})

test('frontal cuts sample each source scanline once in the registered coordinate system',()=>{
  const result=[]
  const view={pixel:800,stature:1.92,placement:{height:2.32,y:-.17},origin:{y:.01},cuts(t){
    result.push(800*(1-(t*1.92+.18)/2.32))
    return drawing(1).cuts(t*1.92/2)
  }}
  const trace=handTrace(view,1,2,.31,1)
  assert.equal(trace.step,2.32/800)
  assert.ok(result.every(x=>Math.abs(x-Math.floor(x)-.5)<1e-8))
  assert.equal(new Set(result.map(Math.floor)).size,result.length)
  assert.ok(Math.abs(trace.tip-.82)<=trace.step)
  assert.ok(Math.abs(trace.thumb-.88)<=trace.step)
})

function profileDrawing({fingers=true,pair=false,connected=true}={}){
  const w=512,h=512,g=new Uint8Array(w*h).fill(255)
  for(const x of pair?[230,268]:[249]){
    for(let y=connected?230:255;y<=302;y++){
      g[w*y+x]=g[w*y+x+15]=60
      if(fingers&&y>=283)g[w*y+x+5]=g[w*y+x+10]=60
    }
    for(let i=x;i<=x+15;i++)g[w*302+i]=60
  }
  return {ink:{w,h,g,origin:{x:0,y:0},stature:2},placement:{x:0,y:0,height:2.048}}
}

test('a profile hand can be tracked over the thigh with a different fingertip height',()=>{
  const trace=handProfile(profileDrawing(),0,1,.83)
  assert.equal(trace.profile,true)
  assert.equal(trace.step,.004)
  assert.equal(trace.rows[0].y,.83)
  assert.ok(Math.abs(trace.rows[20].hi-trace.rows[20].lo-.06)<1e-8)
  assert.ok(Math.abs(trace.rows[20].y-.91)<1e-8)
})

test('a sleeve, disconnected mark or ambiguous pair cannot supply a profile observation',()=>{
  for(const options of [{fingers:false},{connected:false},{pair:true}])
    assert.equal(handProfile(profileDrawing(options),0,1,.83),undefined)
  assert.equal(handProfile(undefined,0,1,.83),undefined)
})

test('posed digit faces may share an edge but may not cross another digit',()=>{
  const p=[.4,1,0, .45,1.1,0, .5,1,0, .45,1.02,-.05, .45,1.02,.05, .49,1.1,.05]
  const body={anchor:p,triangles:[0,1,2, 1,2,3]}
  assert.equal(crossedFingers(body,p),false)
  body.triangles.push(3,4,5)
  assert.equal(crossedFingers(body,p),true)
  const shifted=p.slice()
  for(const k of [9,12,15])shifted[k]+=.15
  assert.equal(crossedFingers(body,shifted),false)
})

test('tracks four finger centres and follows the forearm past nearby torso lines',()=>{
  const view=profileDrawing({fingers:false})
  const {g,w}=view.ink
  for(let y=150;y<230;y++){
    g[w*y+249]=g[w*y+264]=60
    if(y<=210)g[w*y+268]=60
  }
  for(let x=249;x<=264;x++)g[w*282+x]=60
  for(let y=283;y<302;y++){
    const lines=y<296?[253,257,261]:y<300?[253,258]:[253,257]
    for(const x of lines)g[w*y+x]=60
  }
  const trace=handProfile(view,0,1,.83)
  assert.equal(trace.arm,true)
  assert.ok(trace.ends[0]<trace.ends[2]&&trace.ends[2]<trace.ends[3])
  assert.ok(Math.abs(trace.ends[3]-.85)<1e-8)
  const centers=trace.rows[10].centers
  assert.equal(centers.length,4)
  assert.ok(centers.every((x,i)=>!i||x>centers[i-1]))
  const upper=trace.rows.at(-1)
  assert.ok(Math.abs(upper.hi-upper.lo-.06)<1e-8)
  assert.ok(upper.y>1.36)
})

function profileSheet(){
  const v=profileDrawing({fingers:false})
  const {w,h,g,origin,stature}=v.ink
  for(let y=150;y<=230;y++)g[w*y+249]=g[w*y+264]=60
  for(let x=249;x<=264;x++)g[w*255+x]=60
  for(let y=283;y<302;y++)for(const x of [253,257,261])g[w*y+x]=60
  return {...v,side:true,mask:{w,h},origin,stature,score:()=>1,
    pointFor:()=>(p,i)=>({x:p[3*i+2],y:p[3*i+1]})}
}

test('profile pixels follow the original ink past the wrist crease, independent of the shared tip',()=>{
  const view=profileSheet(),trace=handProfile(view,0,1,.83)
  const crop=profileMask(view,trace)
  const at=(x,y)=>crop.pixels[(y-crop.top)*crop.width+x-crop.left]
  for(const y of [180,254,255,256,300]){
    assert.equal(at(245,y),0)
    assert.equal(at(257,y),1)
    assert.equal(at(268,y),0)
  }
  assert.equal(at(257,304),0)
  assert.deepEqual(profileTargets(view,trace,crop)[0],[257,255.5])
  assert.deepEqual(profileMask(view,handProfile(view,0,1,.842)),crop)
  assert.equal(profileMask(view,{...trace,arm:false}),undefined)
})

test('the facing crop honours the signed image side, registration and native pixel scale',()=>{
  const rows=Array.from({length:512},()=>[[149,158],[190,324],[354,368]])
  const v={mask:{w:512,h:512,rows},origin:{x:.01,y:.01},stature:2,placement:{x:.01,y:.01,height:2.048}}
  const t={rows:[{lo:.39,hi:.45}],tip:.83}
  const positive=facingMask(v,t,1),negative=facingMask(v,t,-1)
  assert.equal(positive.pixels.reduce((a,b)=>a+b),14*positive.height)
  assert.equal(negative.pixels.reduce((a,b)=>a+b),9*negative.height)
  assert.equal(positive.top,negative.top)
})

test('the extra gesture needs a relaxed stance and a complete side observation',async()=>{
  const ctx={body:{jointNames:['hand_l']},fitIdentity:()=>assert.fail('unqualified probe')}
  const state={pose:'relaxed'}
  const view=profileSheet()
  assert.equal(await fitSideArms(ctx,state,{...view,side:false}),null)
  assert.equal(await fitSideArms(ctx,state,{...view,ink:null}),null)
  assert.equal(await fitSideArms(ctx,{...state,pose:'open'},view),null)
  assert.equal(await fitSideArms(ctx,{...state,poseOffsets:[1]},view),null)
})

function gestureFixture(){
  const view=profileSheet()
  const bones=['root','upperarm_l','hand_l']
  const body={jointNames:bones,parents:[-1,0,1],anchor:[],triangles:[],offsets:[0],weights:[],jointIds:[]}
  const xyz=[]
  // Five strips of a synthetic arm. The model projects two pixels to
  // the right until a seven-degree wrist turn aligns it to the drawing.
  for(const [i,id] of ['thumb','index','middle','ring','pinky'].entries()){
    for(const n of [1,2,3]){bones.push(id+'_0'+n+'_l');body.parents.push(2)}
    for(const y of [150,303])for(const x of [249,265]){
      xyz.push(.45+i*.001,(512-y)*.004,(x-256)*.004)
      body.anchor.push(.41+i*.01,1,0)
      body.jointIds.push(bones.length-1)
      body.offsets.push(body.weights.push(1))
    }
    for(const j of [0,2,1,2,3,1])body.triangles.push(4*i+j)
  }
  body.vertexCount=xyz.length/3
  body.topology={offsets:Array(body.vertexCount+1).fill(0),neighbors:[]}
  const joints=bones.flatMap(()=>[.4,1.026,.004])
  const restRotations=bones.flatMap(()=>[0,0,0,1])
  const ctx={body,fitIdentity(_,s){
    const dx=(1-(s.angles.hand_l?.[2]??0)/7)*.008
    return {joints,restJoints:joints,restPositions:body.anchor,restRotations,
      positions:xyz.map((v,i)=>i%3===2?v+dx:v)}
  }}
  const state={pose:'relaxed',digits:{wristWidth:5,left:{thumbBase:7}},angles:{foot_l:[1,2,3]}}
  return {ctx,state,view}
}

test('a separate gesture updates only arm angles and leaves the shared shape and other joints intact',async()=>{
  const {ctx,state,view}=gestureFixture()
  const original=structuredClone(state)
  const patch=await fitSideArms(ctx,state,view)
  assert.deepEqual(state,original)
  assert.deepEqual(patch,{angles:{hand_l:[0,0,7],hand_r:[0,0,7]},digits:{}})
  assert.equal(await fitSideArms(ctx,{...state,angles:{...state.angles,...patch.angles}},view),undefined)
})

test('repeat alignment preserves an equal saved gesture and replaces one that fits less well',async()=>{
  const {ctx,state,view}=gestureFixture()
  const angles={hand_l:[0,0,7],hand_r:[0,0,7]}
  const saved={angles,digits:{thumbIp:3}}
  state.attachments={referenceSide:{armPose:saved}}
  const original=structuredClone(state)
  assert.equal(await fitSideArms(ctx,state,view),saved)
  assert.deepEqual(state,original)
  state.attachments.referenceSide.armPose={angles:{hand_l:[0,0,3.5]},digits:{}}
  assert.deepEqual(await fitSideArms(ctx,state,view),{angles,digits:{}})
  // A shared stance that already fits does not need the old override.
  assert.equal(await fitSideArms(ctx,{...state,angles},view),undefined)
})

test('a missing trace, crop or comparable shared hand is inconclusive on repeat',async()=>{
  const {ctx,state,view}=gestureFixture()
  state.attachments={referenceSide:{armPose:{angles:{hand_l:[0,0,7]},digits:{}}}}
  const blank={...view,ink:{...view.ink,g:new Uint8Array(view.ink.g.length).fill(255)}}
  assert.equal(await fitSideArms(ctx,state,blank),null)
  const noCrop={...ctx,body:{...ctx.body,parents:null}}
  assert.equal(await fitSideArms(noCrop,state,view),null)
  const shifted={...state,angles:{hand_l:[0,0,90]}}
  assert.equal(await fitSideArms(ctx,shifted,view),null)
})

test('the saved gesture and new probes must both pass the shared camera outline check',async()=>{
  const {ctx,state,view}=gestureFixture()
  const saved={angles:{hand_l:[0,0,3.5]},digits:{}}
  state.attachments={referenceSide:{armPose:saved}}
  const base=ctx.fitIdentity(false,state).positions[2]
  view.score=()=>assert.fail('would reapply the displayed gesture')
  view.scoreShared=m=>m.positions[2]>=base-.005?1:.98
  assert.equal(await fitSideArms(ctx,state,view),saved)
  view.scoreShared=m=>m.positions[2]>=base?1:.98
  assert.equal(await fitSideArms(ctx,state,view),undefined)
})

test('a paired elbow adjustment can recover a good hand fit rejected by the full outline',async()=>{
  const {ctx,state,view}=gestureFixture()
  const rig=ctx.fitIdentity
  ctx.fitIdentity=(_,s)=>({...rig(_,s),angles:s.angles})
  // In this projection, rotating just the wrist exposes the elbow.
  // An opposing shoulder and forearm turn keeps the elbow inside.
  view.scoreShared=({angles:a})=>{
    if(!a.hand_l?.[2])return 1
    const shoulder=a.upperarm_l?.[2]??0,elbow=a.lowerarm_l?.[2]??0
    return shoulder>0&&Math.abs(1.5*shoulder+elbow)<1e-6?1:.9996
  }
  const fit=await fitSideArms(ctx,state,view)
  assert.equal(view.scoreShared(fit),1)
  assert.equal(fit.angles.hand_l[2],7)
  assert.deepEqual(fit.angles.upperarm_l,fit.angles.upperarm_r)
  assert.deepEqual(fit.angles.lowerarm_l,fit.angles.lowerarm_r)
  // The same recovery must be rejected if it drives a wrist inside.
  ctx.fitIdentity=(_,s)=>{
    const m=rig(_,s),joints=m.joints.slice()
    if(s.angles.upperarm_l?.[2]&&s.angles.lowerarm_l?.[2])joints[6]=.05
    return {...m,joints,angles:s.angles}
  }
  assert.equal(await fitSideArms(ctx,state,view),undefined)
})

test('a saved gesture cannot reintroduce shape changes, per-hand conflicts or a hidden wrist crossing',async()=>{
  const {ctx,state,view}=gestureFixture()
  const angles={hand_l:[0,0,7],hand_r:[0,0,7]}
  for(const digits of [{wristWidth:10},{thumbBase:2}]){
    state.attachments={referenceSide:{armPose:{angles,digits}}}
    assert.deepEqual(await fitSideArms(ctx,state,view),{angles,digits:{}})
  }
  const rig=ctx.fitIdentity
  ctx.body.jointNames.push('hand_r')
  ctx.body.parents.push(0)
  ctx.fitIdentity=(_,s)=>{
    const m=rig(_,s)
    const hidden=s.angles.hand_r?.[2]===5
    return {...m,joints:[...m.joints,hidden?-.1:-.4,1.026,.004]}
  }
  state.attachments.referenceSide.armPose={angles:{...angles,hand_r:[0,0,5]},digits:{}}
  assert.deepEqual(await fitSideArms(ctx,state,view),{angles,digits:{}})
})

test('a distinct outer fingertip is visible beyond the longest finger but a smooth or isolated edge is inconclusive',()=>{
  const trace=edge=>({tip:.83,step:.002,rows:edge.map(hi=>({hi}))})
  const found=outerTip(trace([.30,.302,.304,.306,.321,.322,.324,.325]),2)
  assert.ok(Math.abs(found[0]-.320)<1e-6)
  assert.ok(Math.abs(found[1]-.838)<1e-6)
  assert.equal(outerTip(trace([.30,.302,.304,.306,.308,.310,.312]),2),undefined)
  assert.equal(outerTip(trace([.30,.302,.304,.306,.321,.307,.308]),2),undefined)
})
