import test from 'node:test'
import assert from 'node:assert/strict'
import {features,variants,visibleSkin,poseStatus} from '../../scripts/qa/match-eval/trace.js'

const pt=(x,y)=>({x,y})
const points={33:pt(-2,1),263:pt(2,1),13:pt(0,.1),14:pt(0,-.1),61:pt(-1,0),291:pt(1,.5),
  50:pt(-1,.5),280:pt(1,.75),133:pt(-1,1),362:pt(1,1),159:pt(-1,1.2),145:pt(-1,1),386:pt(1,1.3),374:pt(1,1)}
test('eye frame preserves signed asymmetric elevation after roll and retry',()=>{
  const rotated=Object.fromEntries(Object.entries(points).map(([k,{x,y}])=>[k,pt(-y,x)]))
  const a=features({points}),b=features({points:rotated})
  assert.deepEqual(a,b)
  assert.equal(a.left.corner,.242536)
  assert.equal(a.right.corner,0)
  assert.equal(a.left.cheek,-.0625)
  assert.equal(a.right.aperture,.2)
  const f=features({retry:true,points:Object.fromEntries(Object.entries(points).map(([k,{x,y}])=>[k,pt(-x,y)])),
    blendshapes:{mouthSmileLeft:.3,mouthSmileRight:.7}})
  assert.equal(f.right.corner,.242536)
  assert.equal(f.left.smile,.7)
})
test('ablation preserves other expression and raw channels without mutating input',()=>{
  const s={head:{expression:{smile:.2,blinkL:.4},rawExpression:{x:1,mouthCornerPullL:.1}}}
  const v=variants(s,{smile:.6},{mouthSmileLeft:.8,mouthSmileRight:.4})
  assert.equal(v.current.head.expression.smile,.2)
  assert.equal(v.off.head.expression.smile,0)
  assert.deepEqual(v.off.head.rawExpression,{x:1})
  assert.deepEqual(v.unscaled.head.expression,{smile:.6,blinkL:.4})
  assert.deepEqual(v.asymmetric.head.rawExpression,{x:1,mouthCornerPullL:.8,mouthCornerPullR:.4})
  assert.equal(s.head.rawExpression.mouthCornerPullL,.1)
})
test('common support excludes hidden samples and records missing sites',()=>{
  const pixels=v=>({width:101,height:101,data:new Uint8ClampedArray(101*101*4).fill(v)})
  const p={33:pt(-.4,0),263:pt(.4,0),50:pt(0,0)}
  const mask=v=>({width:101,height:101,data:new Uint8Array(101*101).fill(v)})
  const score=(hair,skin)=>visibleSkin({pixels:pixels(0),points:p,skin:mask(3),hair:mask(0)},
    {pixels:pixels(255),points:p,skin,hair})
  const v=score(mask(0),mask(255))
  assert.equal(v.sites[50].coverage,1)
  assert.equal(v.sites[50].delta.dL,100)
  assert.equal(v.sites[50].delta.dE,100)
  assert.deepEqual(v.missing,[280,151,199])
  assert.equal(score(mask(1),mask(255)).sites[50].delta,null)
  assert.equal(score(mask(0),mask(0)).sites[50].coverage,0)
})
test('unsettled pose is distinct from a failed read',()=>{
  assert.deepEqual(poseStatus({unstable:true,draws:5},123),{status:'pending',draws:5,elapsedMs:123})
  assert.equal(poseStatus({error:'none'},8).status,'failed')
  assert.equal(poseStatus({draws:2},7).status,'settled')
})

test('skin pairs require coincident visible offsets and match a mirrored photo',()=>{
  const p={33:pt(-.4,0),263:pt(.4,0),50:pt(-.2,0),280:pt(.2,0)}
  const image=fn=>({width:100,height:100,data:Uint8Array.from({length:10000},(_,i)=>fn(i%100))})
  const black={width:100,height:100,data:new Uint8ClampedArray(40000)}
  const photo={pixels:black,points:p,skin:image(()=>3),hair:image(x=>x>=30?1:0)}
  const render={pixels:black,points:p,skin:image(()=>255),hair:image(x=>x<30?255:0)}
  const s=visibleSkin(photo,render).sites[50]
  assert.ok(s.photoVisible>100&&s.renderVisible>100)
  assert.equal(s.common,0)
  assert.equal(s.delta,null)
  const flipped={...p,33:p[263],263:p[33],50:p[280],280:p[50]}
  const pixels={...black,reverse:true,data:new Uint8ClampedArray(40000)}
  for(let i=0;i<10000;i++)if(i%100>50)pixels.data.fill(255,4*i,4*i+3)
  const v=visibleSkin({...photo,pixels,points:flipped,retry:true,hair:image(()=>0)},{...render,hair:image(()=>0)})
  assert.equal(v.sites[50].delta.dL,-100)
  assert.equal(v.sites[280].delta.dL,0)
})

test('paired site count and medians cannot be rescued by an almost hidden patch',()=>{
  const p={33:pt(-.5,0),263:pt(.5,0),50:pt(0,0)},width=100,height=100
  const pixels={width,height,data:new Uint8ClampedArray(40000)}
  const channel=v=>({width,height,data:new Uint8Array(10000).fill(v)})
  const photo={points:p,pixels,hair:channel(0),skin:channel(3)}
  const render={points:p,pixels,hair:channel(0),skin:channel(0)}
  const site=()=>visibleSkin(photo,render).sites[50]
  for(let i=0;i<19;i++)render.skin.data[100*50+41+i]=255
  assert.equal(site().common,19)
  assert.equal(site().delta,null)
  render.skin.data[100*51+50]=255
  assert.equal(site().common,20)
  assert.equal(site().delta.dE,0)
})

test('smile controls remove fitted corner lift from all counterfactual renders',()=>{
  const s={head:{expression:{smile:.6},rawExpression:{mouthCornerUpL:.7,mouthCornerUpR:.3,eyeLookInL:.1}}}
  const v=variants(s,{smile:.6},{})
  for(const k of ['off','unscaled','asymmetric'])assert.equal(v[k].head.rawExpression.mouthCornerUpL,undefined)
  assert.equal(v.current.head.rawExpression.mouthCornerUpR,.3)
  assert.equal(v.off.head.rawExpression.eyeLookInL,.1)
})

test('parity geometry distinguishes head depth, projected span and mirrored detector sides',async()=>{
  const {landmarks,spans,detectorSpans,tint}=await import('../../scripts/qa/match-eval/parity.js')
  const ids=landmarks(v=>v+100)
  assert.deepEqual([ids[291],ids[61],ids[6],ids[2],ids[152]],[6135,6235,2935,17148,2977])
  const p=[]
  p[291]={x:3,y:4,z:12};p[61]=pt(0,0)
  p[159]=pt(0,0);p[145]=pt(0,.125)
  assert.equal(spans(p).mouthWidth,13)
  const detector=detectorSpans({points:p,photo:{height:8},retry:true})
  assert.equal(detector.mouthWidth,40)
  assert.equal(detector.leftLid,1)
  assert.equal(detector.rightLid,null)
  assert.deepEqual([-100,0,100].map(tint),[-75,25,75])
})

test('parity allows measured floating spread only, never a width or control change',async()=>{
  const {compareParity}=await import('../../scripts/qa/match-eval/compare-parity.mjs')
  const row=(x,width=4,head='abc')=>[{image:{key:'sample'},parity:{controls:{head}},
    steps:[{region:'mouth',mouth:{value:width}}],render:{points:[{x,y:0}]}}]
  const test=probe=>compareParity(row(0),row(.0001),probe)
  assert.equal(test(row(.0001)).pass,true)
  assert.deepEqual(test(row(.0002)).outside,['render.points.x'])
  assert.deepEqual(test(row(0,6)).changes[0].fields,['width'])
  assert.deepEqual(test(row(0,4,'xyz')).changes[0].fields,['controls'])
  assert.equal(compareParity(row(0),row(0,6),row(0)).pass,false)
})
