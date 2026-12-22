import {test} from 'node:test'
import assert from 'node:assert/strict'
import {drawingMask,drawingView} from '../../src/app/auto-align/drawing.js'
import {sections,fitDrawing} from '../../src/app/auto-align/fit-drawing.js'
import {shapeProportions} from '../../src/epic/proportions.js'
import {activeDetail} from '../../src/epic/breasts.js'
import {folded} from '../../src/precision/solve/step.js'
import {identityKey,neutralState} from '../../src/rig/schema.js'
import {restoreTab} from '../../src/app/reset.js'
import {calculate,project} from '../../src/app/models.js'
import {normalizeProject,bundle,readProject} from '../../src/app/storage.js'

const close=(a,b,eps=1e-6)=>assert.ok(Math.abs(a-b)<eps,`${a} should be close to ${b}`)

// Synthetic paper drawings independent of the mesh rasterizer. Each pixel
// covers a centimetre, with a 28 px margin above and below a 2 m figure.
function paper(draw){
  const data=new Uint8Array(256*256*4).fill(255)
  draw((x,y,w,h,color=32)=>{
    for(let j=y;j<y+h;j++)for(let i=x;i<x+w;i++)data.fill(color,(j*256+i)*4,(j*256+i)*4+3)
  })
  return drawingMask(data,256,256)
}
function drawing(angle){
  return paper(rect=>{
    if(angle==='Side')return rect(120,28,16,200)
    rect(116,28,24,200)
    rect(96,70,64,10)
    rect(96,80,6,58)
    rect(154,80,6,58)
  })
}

test('ink extraction keeps enclosed white areas and open limb gaps, rejecting detached marks and crops',()=>{
  const mask=paper(rect=>{
    rect(110,28,36,200)
    rect(112,30,32,196,255)
    rect(90,70,20,10)
    rect(90,80,6,45)
    rect(150,80,8,40)
  })
  assert.deepEqual([mask.top,mask.bottom],[28,228])
  assert.deepEqual(mask.rows[90],[[90,96],[110,146]])
  assert.equal(mask.inside(0,0),true)
  assert.equal(mask.inside(-24/256,38/256),false)
  assert.equal(mask.inside(.6,0),null)
  assert.throws(()=>paper(()=>{}),/figure/)
  assert.throws(()=>paper(rect=>rect(0,28,28,200)),/space/)
  assert.throws(()=>paper(rect=>rect(120,0,18,200)),/crown/)
})

// Closed boxes with a separate pair of arms. Width and depth are
// deliberately wrong, while the crown and feet line up perfectly.
function boxes(width=.15,depth=.07){
  const positions=[],triangles=[],anchor=[]
  function box(x0,x1,y0,y1,z,arm=false){
    const n=positions.length/3
    for(const y of [y0,y1])for(const [x,d] of [[x0,-z],[x1,-z],[x1,z],[x0,z]]){
      positions.push(x,y,d)
      anchor.push(arm?Math.sign(x)*.4:x,y,d)
    }
    for(let i=0;i<4;i++){
      const a=n+i,b=n+(i+1)%4
      triangles.push(a,a+4,b,b,a+4,b+4)
    }
    for(const i of [0,1,2,0,2,3,4,6,5,4,7,6])triangles.push(i+n)
  }
  box(-width,width,0,2,depth)
  box(-.32,.32,1.48,1.58,.05)
  box(-.32,-.26,.9,1.48,.04,true)
  box(.26,.32,.9,1.48,.04,true)
  const body={triangles,anchor,jointNames:['hand_l'],vertexCount:positions.length/3}
  const model={positions,restPositions:positions,joints:[.29,1.09,0]}
  return {body,model}
}

const placement={x:0,y:-.28,height:2.56}
const origin={x:0,y:0,z:0}
const view=(angle,item=placement,offset=origin)=>drawingView(boxes().body,
  {angle,key:'reference'+angle,item:()=>item},drawing(angle),2,offset)
const ctx={body:boxes().body,fitIdentity(_,s){
  const {waist=0,waistDepth=0}=s.detail.proportions??{}
  return boxes(.15*(1+waist/100),.07*(1+waistDepth/100)).model
}}

test('registration subtracts paper margins once and keeps deliberate offsets, handedness and scale',()=>{
  const saved={...placement,x:.012}
  const registered=view('Front',saved)
  assert.deepEqual(registered.placement,saved)
  close(registered.cuts(.6)[1][0],-.108)
  const unregistered=view('Back',{x:0,y:0,height:2})
  close(unregistered.placement.height,2.56)
  close(unregistered.placement.y,-.28)
  const point=[.2,.5,.12],offset={x:.1,y:.02,z:.04}
  for(const [angle,u] of [['Front',.3],['Back',-.3],['Side',-.16]]){
    const p=view(angle,placement,offset).pointFor()(point,0)
    close(p.x,u)
    close(p.y,.52)
  }
  assert.throws(()=>view('Front',{...placement,camera:{ortho:false}}),/orthographic/)
})

test('section measurements separate passing arms from torso width and profile depth',()=>{
  const {body,model}=boxes()
  const row=sections(body,model,2)[60]
  close(row.armIn,.26)
  close(row.armOut,.32)
  close(row.span,.32)
  close(row.outer,.15)
  close(row.front,.07)
  close(row.back,.07)
})

test('body-only fitting improves all three registered silhouettes while keeping pose, pins and photos fixed',async()=>{
  const state=project('asian')
  state.angles.hand_l=[4,0,-5]
  state.targets[7]=92
  const original=structuredClone(state)
  const views=['Front','Side','Back'].map(angle=>view(angle))
  const result=await fitDrawing(ctx,state,views,false,()=>{})
  assert.ok(result.state,result.error??result.unchanged)
  assert.deepEqual(state,original)
  assert.deepEqual(result.state.angles,original.angles)
  assert.equal(result.state.fittedArms,undefined)
  assert.equal(result.state.pose,original.pose)
  assert.deepEqual(result.state.targets,original.targets)
  assert.deepEqual(result.placements,views.map(v=>[v.key,placement]))
  for(const [i,after] of result.info.after.entries()){
    assert.ok(after>result.info.before[i]+.05)
    assert.ok(after>.95)
  }
  const fitted=ctx.fitIdentity(false,result.state)
  const waist=sections(ctx.body,fitted,2)[60]
  // The source grid resolves one centimetre.
  close(waist.outer,.12,.01)
  close(waist.front,.08,.01)
})

test('a new drawing pose retains fitted arms through storage and clears them on pose reset',async()=>{
  const state=project('asian')
  const views=['Front','Side','Back'].map(angle=>view(angle))
  const fit=s=>fitDrawing(ctx,s,views,true,()=>{})
  const {state:fitted}=await fit(state)
  assert.equal(fitted.fittedArms,true)
  assert.equal(state.fittedArms,undefined)
  const restored=await readProject(await bundle(fitted))
  assert.equal(restored.fittedArms,true)
  const usesFittedArms=s=>calculate({evaluate:(_,pose,options)=>options.fittedArms},s)
  assert.equal(usesFittedArms(restored),true)
  assert.equal(usesFittedArms({...restored,pose:'study'}),false)
  assert.equal(usesFittedArms({...restored,fittedArms:undefined}),false)
  const bind=identityKey(restored)
  assert.equal(neutralState(restored).fittedArms,undefined)
  restoreTab(restored,state,'Pose')
  assert.equal(identityKey(restored),bind)
  assert.equal(restored.fittedArms,undefined)
  state.detail.proportions={waist:1}
  const legacy=await fit(state)
  assert.equal(legacy.state.fittedArms,undefined)
})

test('a single frontal view preserves unobserved depth and a lone profile cannot fit the width',async()=>{
  const s=project('asian')
  s.detail.proportions={waistDepth:8.5}
  const result=await fitDrawing(ctx,s,[view('Front')],false,()=>{})
  assert.equal(result.state.detail.proportions.waistDepth,8.5)
  assert.ok(result.state.detail.proportions.waist<0)
  const profile=await fitDrawing(ctx,s,[view('Side')],true,()=>{})
  assert.match(profile.error,/front or back/i)
})

test('an already matching silhouette and an offset pose are left untouched',async()=>{
  const s=project('asian')
  s.detail.proportions={waist:-20}
  const initial=structuredClone(s)
  const front=view('Front')
  const result=await fitDrawing(ctx,s,[front],false,()=>{})
  assert.ok(result.unchanged)
  assert.deepEqual(s,initial)
  const offset=await fitDrawing(ctx,{...s,poseGround:.2},[front],true,()=>{})
  assert.ok(offset.error)
  assert.equal(offset.state,undefined)
})

test('a profile without visible fingers cannot remove a saved gesture during fitting or a repeat',async()=>{
  const state=project('asian')
  const armPose={angles:{hand_l:[0,0,7]},digits:{}}
  state.attachments.referenceSide={...placement,armPose}
  const fit=s=>fitDrawing(ctx,s,[view('Front'),view('Side')],true,()=>{})
  const first=await fit(state)
  assert.ok(first.state,first.error??first.unchanged)
  assert.equal(first.info.clearArm,false)
  assert.equal(first.state.attachments.referenceSide.armPose,armPose)
  const repeated=await fit(first.state)
  assert.ok(repeated.unchanged)
  assert.equal(state.attachments.referenceSide.armPose,armPose)
})

test('full body fold guard checks triangles beyond the facial vertex range',()=>{
  const a=25000,t=[a,a+1,a+2]
  const p=new Float32Array((a+3)*3)
  p.set([0,0,0,1,0,0,0,1,0],a*3)
  const flipped=p.slice()
  flipped[3*a+3]=-1
  assert.equal(folded(t,p,flipped),false)
  assert.equal(folded(t,p,flipped,a+3),true)
})

test('bind edits move skin and skeleton together, keep the floor and crown and leave the source intact',()=>{
  const data={
    jointNames:['root','head','upperarm_l','lowerarm_l','hand_l','thigh_l','calf_l','foot_l'],
    contours:[],triangles:[0,1,2]
  }
  const rest={
    joints:Float32Array.of(0,0,0, 0,1.6,0, .18,1.4,0, .3,1.2,0, .45,1,0, .1,.9,0, .11,.48,0, .12,.08,0),
    positions:Float32Array.of(0,1.8,0, .12,0,0, .11,.48,0, -.11,.48,0, .45,1,0, .08,1.6,0)
  }
  const initial=structuredClone(rest)
  assert.equal(shapeProportions(data,rest,{}),rest)
  assert.equal(shapeProportions(data,rest,{head:0}),rest)
  const m=shapeProportions(data,rest,{arm:12,head:20,kneeY:30,kneeZ:-8})
  assert.deepEqual(rest,initial)
  close(m.positions[1],1.8)
  close(m.positions[4],0)
  close(m.positions[7],.51)
  close(m.positions[8],-.008)
  close(m.positions[9],-m.positions[6])
  close(m.positions[10],m.positions[7])
  close(m.positions[15],.096)
  assert.ok(m.positions[12]>.45)
  assert.deepEqual(m.positions.slice(6,9),m.joints.slice(18,21))
  assert.deepEqual(m.positions.slice(12,15),m.joints.slice(12,15))
})

test('the archive preserves the style and proportions independently of sculpt, and rejects malformed edits',async()=>{
  const s=project('asian')
  s.custom=false
  s.look.renderStyle='anime'
  s.detail.proportions={arm:6.2,head:23,ankleZ:-4}
  const saved=await readProject(await bundle(s))
  assert.equal(saved.look.renderStyle,'anime')
  assert.deepEqual(activeDetail(saved).proportions,s.detail.proportions)
  saved.look.renderStyle='realistic'
  assert.deepEqual(activeDetail(saved).proportions,s.detail.proportions)
  for(const bad of [{unknown:1},{head:900},{waist:NaN},{arm:'10'},[]]){
    assert.throws(()=>normalizeProject({...s,detail:{proportions:bad}}),/invalid (body proportion|project value)/i)
  }
})

test('Before uses the saved frame when a reset drawing has paper margins',async()=>{
  const item={x:0,y:0,height:2}
  const state=project('asian')
  state.attachments={referenceFront:item}
  const front=view('Front',item)
  const saved=drawingView(ctx.body,{angle:'Front',key:'referenceFront',item:()=>item},drawing('Front'),2,origin,true)
  const expected=saved.score(ctx.fitIdentity(false,state))
  const result=await fitDrawing(ctx,state,[front],false,()=>{})
  assert.ok(result.state,result.error??result.unchanged)
  close(result.info.before[0],expected)
  assert.deepEqual(result.placements[0][1],placement)
  assert.deepEqual(item,{x:0,y:0,height:2})
})
