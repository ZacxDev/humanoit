// The photo match's nose fit (src/app/match-image/nose/). Public tier: no models, no browser. Expected values are
// literals: hand-derived geometry, or the research code's own outputs (feat/nose-synth scripts/synth/train
// data.py / measures.py / fitter.py, torch grid_sample) where named.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {POINTS,VERTEX,NOSE_STAGE,CHIN_STAGE,STEPS,noseMeasures,inSteps} from '../../src/app/match-image/nose/points.js'
import {cropMatrix,frameMatrix,noseFrame,noseMatrix,boxMatrix,apply,invert} from '../../src/app/match-image/nose/frame.js'
import {warpCrop} from '../../src/app/match-image/nose/warp.js'
import {probeDeltas,solveStep,boundStep,halve,roundHalfEven,fitNose,SLIDERS,MAX_EVALUATIONS} from '../../src/app/match-image/nose/fitter.js'
import {decode,merge,faceBox,readPhoto,readView,createNet} from '../../src/app/match-image/nose/reader.js'
import {noseParams,applyNose} from '../../src/app/match-image/nose/apply.js'
import {viewSquare,toView,toFrame,PAIRS,NATIVE,noseProbe,blankFrame} from '../../src/app/match-image/nose/probe.js'
import {Matrix4,Vector3} from 'three'
import {fitNoseToPhoto} from '../../src/app/match-image/nose/step.js'

const close=(a,b,tol=1e-6)=>{
  if(Array.isArray(b))return b.forEach((v,i)=>close(a[i],v,tol))
  assert.ok(Math.abs(a-b)<=tol,`${a} != ${b} (tol ${tol})`)
}

// Sparse 607-point array with the measure points of the research test (measures.py fixture).
function fixture(){
  const p=[]
  p[POINTS.al[0]]=[-1,0];p[POINTS.al[1]]=[1,0]
  p[POINTS.ac[0]]=[-.5,0];p[POINTS.ac[1]]=[.5,0]
  p[POINTS.en[0]]=[-2,-1];p[POINTS.en[1]]=[2,-1]
  p[POINTS.ex[0]]=[-4,-1];p[POINTS.ex[1]]=[4,-1]
  p[POINTS.nasion]=[0,-1];p[POINTS.tip]=[0,1];p[POINTS.base]=[0,1.5];p[POINTS.chin]=[0,5]
  return p
}

test('measure points: network indices, vertex ids and stage sources',()=>{
  assert.deepEqual(POINTS,{al:[311,479],ac:[98,6],en:[106,14],ex:[105,13],nasion:83,tip:456,base:462,chin:86})
  assert.deepEqual(VERTEX,{al:[11424,17468],ac:[3654,583],en:[4009,938],ex:[3896,825],nasion:2935,tip:17088,base:17148,chin:2977})
  assert.deepEqual(NOSE_STAGE,[311,479,98,6,106,14,83,456,462])
  assert.deepEqual(CHIN_STAGE,[86])
  assert.deepEqual(STEPS,[0.1263,0.0084,0.0542,0.0303])
  assert.equal(PAIRS.length,12) // 4 pairs + nasion, tip, subnasale, chin
  assert.deepEqual(PAIRS.find(([i])=>i===105),[105,3896])
})

test('nose measures: alar width ratio, nose length ratio, tip offset, alar flare',()=>{
  close(noseMeasures(fixture()),[0.5,1/3,0.25,0.5],1e-12)
  close(inSteps([0.1263,0.0084,0.0542,0.0303]),[1,1,1,1],1e-12)
  // Roll cancels: rotate the whole fixture by 30 degrees.
  const c=Math.cos(Math.PI/6),s=Math.sin(Math.PI/6)
  close(noseMeasures(fixture().map(q=>q&&[c*q[0]-s*q[1],s*q[0]+c*q[1]])),[0.5,1/3,0.25,0.5],1e-12)
  // Outer canthi in the other order turn the 'up' direction over: the tip offset is still a length.
  const swapped=fixture();[swapped[POINTS.ex[0]],swapped[POINTS.ex[1]]]=[swapped[POINTS.ex[1]],swapped[POINTS.ex[0]]]
  close(noseMeasures(swapped),[0.5,1/3,0.25,0.5],1e-12)
})

test('crop matrices: literal values and inverse',()=>{
  assert.deepEqual(cropMatrix(2,1.5,2,4),[[2,0,-2],[0,2,-1],[0,0,1]])
  // research data.frame_matrix(1.8, 1.2, 3.0, 0.3, 4)
  close(frameMatrix(1.8,1.2,3,0.3,4),[[1.273782,0.394027,-0.76564],[-0.394027,1.273782,1.18071],[0,0,1]],1e-6)
  const M=frameMatrix(10,20,50,0.7)
  close(apply(invert(M),apply(M,[3,4])),[3,4],1e-9)
  assert.deepEqual(boxMatrix([[0,0],[70,35]]),cropMatrix(35,17.5,100))
})

test('nose and chin crop framing: research nose_matrix values',()=>{
  const p=[]
  p[POINTS.nasion]=[100,80];p[POINTS.base]=[104,140];p[POINTS.ex[0]]=[60,70];p[POINTS.ex[1]]=[150,90];p[POINTS.chin]=[108,220]
  close(noseMatrix(p,'nose'),[[-1.869371,-0.415416,364.371602],[0.415416,-1.869371,291.258418],[0,0,1]],1e-5)
  close(noseMatrix(p,'chin'),[[-1.869371,-0.415416,421.28357],[0.415416,-1.869371,494.396755],[0,0,1]],1e-5)
  const f=noseFrame(p,'nose')
  close([f.cx,f.cy,f.side],[102,110,1.45*Math.hypot(90,20)],1e-9)
  assert.throws(()=>noseFrame(p,'ear'),/nose or chin/)
})

// A 4 x 3 RGBA image: R = 20x + 60y + 5, G = 255 - R, B = 30xy mod 256.
function tiny(){
  const w=4,h=3,rgba=new Uint8ClampedArray(4*w*h)
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const r=20*x+60*y+5,k=4*(y*w+x)
    rgba[k]=r;rgba[k+1]=255-r;rgba[k+2]=(x*y*30)%256;rgba[k+3]=255
  }
  return {rgba,w,h}
}

test('crop sampling matches torch affine_grid + grid_sample (align_corners=False, zeros)',()=>{
  const {rgba,w,h}=tiny()
  const plane=16,R=out=>Array.from({length:4},(_,i)=>Array.from(out.subarray(i*4,i*4+4),v=>v*255))
  const B=out=>Array.from({length:4},(_,i)=>Array.from(out.subarray(2*plane+i*4,2*plane+i*4+4),v=>v*255))
  const a=warpCrop(rgba,w,h,cropMatrix(2,1.5,2,4),4)
  close(R(a),[[35,45,55,65],[65,75,85,95],[95,105,115,125],[125,135,145,155]],1e-3)
  close(B(a),[[5.625,9.375,13.125,16.875],[16.875,28.125,39.375,50.625],[28.125,46.875,65.625,84.375],[39.375,65.625,91.875,118.125]],1e-3)
  const b=warpCrop(rgba,w,h,frameMatrix(1.8,1.2,3,0.3,4),4)
  close(R(b),[[4.7297,15.6819,32.9863,56.6429],[12.2786,39.9071,67.5356,95.164],[50.836,78.4644,106.0929,133.7214],[81.7235,117.0218,144.6502,148.0649]],2e-3)
  close(B(b),[[0,0,0,0],[0.0936,7.2921,24.0188,50.2739],[2.4915,23.6174,54.2717,94.4543],[0,30.4145,74.9963,109.3999]],2e-3)
})

test('fitter pieces: probe direction, ridge step, bounds, halving, numpy rounding',()=>{
  assert.deepEqual(probeDeltas([0,40,90,0],[0,0,60,-80]),[25,-25,-25,-25])
  // Exactly at the travel limit (30 + 25 = 0 + 55): the probe still goes up.
  assert.deepEqual(probeDeltas([30,0,0,0],[0,0,0,0]),[25,25,25,25])
  const dx=solveStep([1,0,0,0],[[1,0,0,0],[0,1,0,0],[0,0,1,0],[0,0,0,1]])
  close(dx,[49.0196078,0,0,0],1e-6)
  assert.deepEqual(boundStep([0,0,90,0],[49.02,-3.4,20,-60.6],[0,0,60,0]),[40,-3,10,-40])
  assert.deepEqual(boundStep([50,0,0,0],[20,0,0,0],[0,0,0,0]),[5,0,0,0])
  assert.deepEqual(boundStep([-50,0,0,0],[-20,0,0,0],[0,0,0,0]),[-5,0,0,0])
  assert.deepEqual(boundStep([60,0,0,0],[20,0,0,0],[0,0,0,0],100),[20,0,0,0])
  assert.deepEqual(halve([9,-9,1,0]),[4,-4,0,0])
  assert.deepEqual([2.5,3.5,-2.5,-3.5,0.4,-0.6].map(roundHalfEven),[2,4,-2,-4,0,-1])
  // wingFlare is not fitted (it stays at the look's value; its slider stays manual).
  assert.deepEqual(SLIDERS,['noseWidth','noseLength','tipAngle'])
  // The start, then per iteration 3 probes and up to 3 tries, 4 iterations.
  assert.equal(MAX_EVALUATIONS,25)
})

const A=[[1,0,0,.3],[0,2,.2,0],[0,.1,1,0],[.2,0,0,1.5]]
const lin=x=>A.map(row=>row.reduce((s,v,j)=>s+v*x[j],0)/50)
function linear(calls){return async xs=>{calls.push(xs.length);return xs.map(lin)}}

test('fit: recovers a linear truth in two iterations (fitter.py test, same numbers)',async()=>{
  const calls=[]
  const {x,log}=await fitNose(linear(calls),async()=>true,lin([10,-20,30,0]),[50,20,-10,40])
  assert.deepEqual(x,[10,-20,30,0])
  assert.equal(log.stop,'small_step')
  assert.equal(log.evaluations,11)
  assert.deepEqual(calls,[1,4,1,4,1])
})

// The shipped fit is three sliders (SLIDERS) against four readings: the evaluation count must follow x's size, not
// the readings'. A3 = A without its wingFlare column.
const A3=A.map(row=>row.slice(0,3))
const lin3=x=>A3.map(row=>row.reduce((s,v,j)=>s+v*x[j],0)/50)

test('fit, three sliders: protections that reject every step cost the start and one probe per slider',async()=>{
  const calls=[]
  const {x,log}=await fitNose(async xs=>{calls.push(xs.length);return xs.map(lin3)},async()=>false,lin3([10,-20,30]),[50,20,-10])
  assert.deepEqual(x,[50,20,-10])
  assert.equal(log.stop,'no_accepted_step')
  // 1 (start) + 3 (probes); every try is invalid, so none is rendered.
  assert.equal(log.evaluations,4)
  assert.deepEqual(calls,[1,3])
})

test('fit, three sliders: each iteration counts three probes and its rendered tries',async()=>{
  const calls=[]
  const {x,log}=await fitNose(async xs=>{calls.push(xs.length);return xs.map(lin3)},async()=>true,lin3([10,-20,30]),[50,20,-10])
  assert.deepEqual(x,[10,-20,30])
  // Two iterations of 3 probes + 1 accepted try each, after the start: 1 + (3 + 1) + (3 + 1).
  assert.deepEqual(calls,[1,3,1,3,1])
  assert.equal(log.evaluations,9)
})

test('fit: protections that reject every step leave the start',async()=>{
  const {x,log}=await fitNose(linear([]),async()=>false,lin([10,-20,30,0]),[50,20,-10,40])
  assert.deepEqual(x,[50,20,-10,40])
  assert.equal(log.stop,'no_accepted_step')
  assert.equal(log.evaluations,5)
  assert.deepEqual(log.iterations[0].tries.map(t=>t.invalid),[true,true,true])
})

test('fit: a step that does not lower the residual is halved, then the fit stops',async()=>{
  const x0=[50,20,-10,40]
  const evaluate=async xs=>xs.length===4?xs.map(x=>lin(x).map((v,i)=>v-lin(x0)[i])):xs.map(x=>x.every((v,i)=>v===x0[i])?[0,0,0,0]:[9,9,9,9])
  const {x,log}=await fitNose(evaluate,async()=>true,[.5,0,0,0],x0)
  assert.deepEqual(x,x0)
  assert.equal(log.stop,'no_accepted_step')
  assert.equal(log.iterations[0].tries.length,3)
  close(log.finalCost,.5,1e-12)
})

test('fit: a candidate that only matches the current cost is not taken',async()=>{
  const x0=[50,20,-10,40]
  // Probes see the linear model (so a step is proposed); every candidate reads exactly as the start does.
  const evaluate=async xs=>xs.length===4?xs.map(x=>lin(x).map((v,i)=>v-lin(x0)[i])):xs.map(()=>[0,0,0,0])
  const {x,log}=await fitNose(evaluate,async()=>true,[.5,0,0,0],x0)
  assert.deepEqual(x,x0)
  assert.equal(log.stop,'no_accepted_step')
  assert.deepEqual(log.iterations[0].tries.map(t=>t.cost),[.5,.5,.5])
})

test('fit: four iterations by default (a 150 move takes 40 + 40 + 40 + 29)',async()=>{
  const {x,log}=await fitNose(linear([]),async()=>true,lin([50,0,0,0]),[-100,0,0,0],{travel:200})
  // The last step is the ridge solution, not the remaining 30: J column 0 = [1, 0, 0, 0.2], r = [0.6, 0, 0, 0.12],
  // (0.6 + 0.024) / (1.04 + 0.02) x 50 = 29.4 -> 29 (the other sliders' parts stay under 0.5). Three iterations: 20.
  assert.deepEqual(x,[49,0,0,0])
  assert.equal(log.iterations.length,4)
  assert.equal(log.stop,'max_iters')
})

test('fit: the travel cap holds (55 from the start)',async()=>{
  const {x}=await fitNose(linear([]),async()=>true,lin([75,0,0,0]),[0,0,0,0],{maxIters:6})
  assert.equal(x[0],55)
  const far=await fitNose(linear([]),async()=>true,lin([75,0,0,0]),[0,0,0,0],{maxIters:6,travel:100})
  assert.deepEqual(far.x,[75,0,0,0])
})

test('reader: decode maps crop points back and flags those outside the crop',()=>{
  const M=cropMatrix(100,100,128)  // source [36, 164] -> crop [0, 256)
  const xy=new Float32Array(607*2)
  xy[0]=128;xy[1]=128      // point 0: crop centre
  xy[2]=-1;xy[3]=10        // point 1: outside (left)
  xy[4]=255.5;xy[5]=0      // point 2: inside the last column
  xy[6]=256;xy[7]=10       // point 3: just past it
  xy[8]=10;xy[9]=256       // point 4: just past the last row
  const {points,inside}=decode(xy,M)
  close(points[0],[100,100],1e-9)
  close(points[1],[36-.5,41],1e-9)
  assert.deepEqual(inside.slice(0,5),[true,false,true,false,false])
  const m=merge([[0,0],[1,1],[2,2]],{points:[[9,9],[8,8],[7,7]],inside:[true,false,true]},[0,1])
  assert.deepEqual(m,[[9,9],[1,1],[2,2]])
})

test('reader: face box from detect.js points (image heights, y up)',()=>{
  // ratio 1.5, 200 px high: x in [-0.75, 0.75] image heights -> [0, 300] px; y = 0.25 -> 50 px, -0.15 -> 130 px.
  const b=faceBox([{x:-.25,y:.25},{x:.25,y:-.15}],1.5,200)
  close([b.cx,b.cy,b.side],[150,90,100/.7],1e-9)
})

// A fake network that returns the true points of its image, mapped into its crop: reading = exact geometry.
const echo=async(id,image,M)=>{
  const xy=new Float32Array(607*2)
  image.truth.forEach((q,k)=>{if(q){const c=apply(M,q);xy[2*k]=c[0];xy[2*k+1]=c[1]}})
  return xy
}

test('reader: photo path merges stage 2 (nose points), stage 3 (chin) and stage 1 (outer canthi)',async()=>{
  const truth=fixture().map(q=>q&&[q[0]*20+300,q[1]*20+300])
  const calls=[]
  // The whole-face stage is off on the tip and the chin (crop px): only the merges give the exact measures.
  const net=async(id,image,M)=>{
    calls.push(id)
    const xy=await echo(id,image,M)
    if(id==='nose-face'){xy[2*POINTS.tip+1]+=4;xy[2*POINTS.chin+1]+=9}
    return xy
  }
  const r=await readPhoto(net,{rgba:null,w:600,h:600,truth},{cx:300,cy:330,side:300})
  assert.deepEqual(calls,['nose-face','nose-face','nose-face','nose-crop','nose-chin'])
  // The network output is float32 (as onnxruntime returns it): ~1e-7 relative error.
  close(r.measures,[0.5,1/3,0.25,0.5],1e-5)
  close(r.reading,[0.5/0.1263,(1/3)/0.0084,0.25/0.0542,0.5/0.0303],1e-3)
  const v=await readView(net,{rgba:null,w:NATIVE,h:NATIVE,truth,points:truth},'nose')
  close(v[POINTS.tip],truth[POINTS.tip],1e-3)
})

test('probe framing: native view square and coordinate round trip',()=>{
  const p=[]
  p[POINTS.nasion]=[300,200];p[POINTS.base]=[300,260];p[POINTS.ex[0]]=[250,190];p[POINTS.ex[1]]=[350,190];p[POINTS.chin]=[300,400]
  close(viewSquare(p,'nose'),[300-116,230-116,232],1e-9)
  close(viewSquare(p,'chin'),[300-116,400-116,232],1e-9)
  const sq=[184,114,232]
  const v=toView([[184,114],[416,346],undefined],sq)
  close(v[0],[0,0],1e-9);close(v[1],[512,512],1e-9);assert.equal(v[2],undefined)
  close(toFrame(v,sq)[1],[416,346],1e-9)
})

test('apply: the three fitted nose sliders and their current values; the change goes through the setters; wingFlare is never written',()=>{
  const head={values:{noseWidth:12,noseLength:-30},anatomy:{left:{wingFlare:-20},right:{wingFlare:-20}}}
  const n=noseParams(head)
  assert.deepEqual(n.params.map(p=>p.key),['noseWidth','noseLength','tipAngle'])
  assert.deepEqual(n.x0,[12,-30,0])
  const s=applyNose({head:structuredClone(head)},{dx:[8,0,-15]})
  assert.equal(s.head.values.noseWidth,20)
  assert.equal(s.head.values.noseLength,-30)
  assert.equal(s.head.values.tipAngle,-15)
  assert.deepEqual([s.head.anatomy.left.wingFlare,s.head.anatomy.right.wingFlare],[-20,-20])
})

// A minimal editor: fitIdentity returns the nose geometry implied by the state's nose sliders.
function geometry(x){
  const [w,l,t,f]=x
  const p=[]
  p[POINTS.al[0]]=[-(20+.1*w+.05*f),0];p[POINTS.al[1]]=[20+.1*w+.05*f,0]
  p[POINTS.ac[0]]=[-(10+.06*f),2];p[POINTS.ac[1]]=[10+.06*f,2]
  p[POINTS.en[0]]=[-30,-40];p[POINTS.en[1]]=[30,-40]
  p[POINTS.ex[0]]=[-80,-40];p[POINTS.ex[1]]=[80,-40]
  p[POINTS.nasion]=[0,-40];p[POINTS.tip]=[0,20+.08*l];p[POINTS.base]=[0,24+.08*l+.04*t];p[POINTS.chin]=[0,120]
  return p.map(q=>q&&[q[0]+400,q[1]+400])
}
// Mesh state for the protections: vertices 0-2 form one triangle (counter-clockwise in z) and vertex 3 is a point
// that moves with noseWidth. `fold`: the fit's triangle reverses when tipAngle > 0 (ctx.fitIdentity, folded);
// `motion`: the rig's posed triangle reverses when wingFlare < 5 (motionGuard).
const triangle=flip=>[0,0,0, 1,0,0, 0,flip?-1:1,0]
function editorFor(head,{fold=false,motion=false}={}){
  // The geometry depends on all four nose sliders; the fit moves only the first three.
  const nose=h=>[...noseParams(h).x0,h.anatomy?.left?.wingFlare??0]
  const anchor=x=>Float32Array.from([...triangle(fold&&x[2]>0),.01*x[0],0,0])
  const rig=motion?{markers:()=>[],apply:(_,h)=>({head:{anchor:Float32Array.from([...triangle(nose(h)[3]<5),0,0,0])}})}:null
  const ctx={body:{head:rig,anchor:new Float32Array(12),triangles:Uint32Array.from([0,1,2])},
    fitIdentity:(_,s)=>{const x=nose(s.head);return {head:{anchor:anchor(x)},nose:x}}}
  const probe=()=>({render:async(m,kind)=>{
    const truth=geometry(m.nose),square=viewSquare(truth,kind)
    return {rgba:null,w:NATIVE,h:NATIVE,truth:toView(truth,square),points:toView(truth,square),square}
  },dispose(){}})
  return {ctx,state:{head},probe}
}

test('step: fits the nose of a known geometry from the face fit start, within the travel cap',async()=>{
  // The photo's wingFlare equals the start's (15): the three fitted sliders can then reach the truth.
  const truthX=[30,-20,25,15]
  const {ctx,state,probe}=editorFor({values:{noseWidth:0,noseLength:10,tipAngle:-5},anatomy:{left:{wingFlare:15},right:{wingFlare:15}}})
  const face={points:[{x:-.2,y:.25},{x:.2,y:-.25}]}
  const photo={rgba:null,w:800,h:800,truth:geometry(truthX)}
  let t=0
  // The chin network reads 5 crop px low on the photo and on the render alike: one chin, read the same way, serves
  // every candidate, so the fit still lands on the truth.
  const net=async(id,image,M)=>{const xy=await echo(id,image,M);if(id==='nose-chin')xy[2*POINTS.chin+1]+=5;return xy}
  const r=await fitNoseToPhoto(ctx,state,{},{},face,{net,probe,pixels:()=>photo,now:()=>t++})
  assert.ok(r.dx,'a change')
  assert.deepEqual(r.start,[0,10,-5])
  assert.equal(r.x.length,3)
  r.x.forEach((v,i)=>assert.ok(Math.abs(v-truthX[i])<=2,`slider ${i}: ${v} vs ${truthX[i]}`))
  assert.deepEqual(r.dx,r.x.map((v,i)=>v-r.start[i]))
  assert.deepEqual(Object.keys(r.ms),['models','photo','chin','renders','reads','total'])
})

test('step: wingFlare stays at the look\'s value when the photo\'s flare differs; only the three sliders move',async()=>{
  const {ctx,state,probe}=editorFor({values:{noseWidth:0,noseLength:10,tipAngle:-5},anatomy:{left:{wingFlare:15},right:{wingFlare:15}}})
  const photo={rgba:null,w:800,h:800,truth:geometry([30,-20,25,-40])}
  const r=await fitNoseToPhoto(ctx,state,{},{},{points:[{x:-.2,y:.25},{x:.2,y:-.25}]},{net:echo,probe,pixels:()=>photo})
  assert.equal(r.dx.length,3)
  assert.deepEqual(r.start,[0,10,-5])
  const s=applyNose({head:structuredClone(state.head)},r)
  assert.deepEqual([s.head.anatomy.left.wingFlare,s.head.anatomy.right.wingFlare],[15,15])
  assert.notDeepEqual([s.head.values.noseWidth,s.head.values.noseLength,s.head.values.tipAngle],[0,10,-5])
})

test('step: skips without a face, for a face crop, and without installed models (no throw, no render)',async()=>{
  const {ctx,state,probe}=editorFor({values:{},anatomy:{}})
  let rendered=0
  const counting=(...a)=>{const p=probe(...a);return {...p,render:async(...b)=>{rendered++;return p.render(...b)}}}
  assert.deepEqual(await fitNoseToPhoto(ctx,state,{},{},null,{net:echo,probe:counting}),{skipped:'no face'})
  assert.deepEqual(await fitNoseToPhoto(ctx,state,{},{},{points:[{x:0,y:0}],crop:{}},{net:echo,probe:counting}),{skipped:'face too small'})
  const missing=await fitNoseToPhoto(ctx,state,{},{},{points:[{x:0,y:0}]},{bytesOf:async()=>null,probe:counting})
  assert.deepEqual(missing,{skipped:'nose models not installed'})
  assert.equal(rendered,0)
})

test('step: the protections hold through the fit (pinned point, folded triangle, posed fold)',async()=>{
  const truthX=[30,-20,25,-10]
  const start=()=>({values:{noseWidth:0,noseLength:10,tipAngle:-5},anatomy:{left:{wingFlare:15},right:{wingFlare:15}}})
  const face={points:[{x:-.2,y:.25},{x:.2,y:-.25}]},photo={rgba:null,w:800,h:800,truth:geometry(truthX)}
  const run=async(head,options)=>{
    const {ctx,state,probe}=editorFor(head,options)
    return fitNoseToPhoto(ctx,state,{},{},face,{net:echo,probe,pixels:()=>photo})
  }
  // A precision point fixed in place (zero offset) on vertex 3, which noseWidth moves: no accepted step can move it.
  const pinned=await run({...start(),precision:{points:{3:[0,0,0]}}})
  assert.equal(pinned.x[0],0)
  assert.equal(pinned.skipped,'nose unchanged')
  assert.equal(pinned.dx,undefined)
  // tipAngle above 0 reverses the fit's triangle: the fit stops at or below 0 (unguarded it reaches ~25).
  const fold=await run(start(),{fold:true})
  assert.ok(fold.x[2]<=0,`tipAngle ${fold.x[2]}`)
  // INVARIANT GUARD, not regression coverage: wingFlare under 5 would reverse the posed triangle (motionGuard), but
  // the fit no longer moves wingFlare (SLIDERS has no wingFlare), so the guard cannot trip here. It pins that, guarded
  // or not, the result is the same and only the three fitted sliders come back.
  const motion=await run(start(),{motion:true}),free=await run(start())
  assert.deepEqual(motion.x,free.x)
  assert.equal(motion.x.length,3)
})

test('step: a mirrored retry reads the photo with the face box mirrored back',async()=>{
  const {ctx,state,probe}=editorFor({values:{},anatomy:{left:{wingFlare:0},right:{wingFlare:0}}})
  const photo={rgba:null,w:800,h:800,truth:geometry([0,0,0,0])}
  const centres=[]
  const net=async(id,image,M)=>{if(id==='nose-face'&&image===photo)centres.push(apply(invert(M),[128,128])[0]);return echo(id,image,M)}
  const points=[{x:.1,y:.1},{x:.3,y:-.1}]
  await fitNoseToPhoto(ctx,state,{},{},{points},{net,probe,pixels:()=>photo})
  await fitNoseToPhoto(ctx,state,{},{},{points,retry:true},{net,probe,pixels:()=>photo})
  // (x + 1/2) * 800 px: box centre x 0.2 -> 560 px; mirrored -0.2 -> 240 px. First stage-1 crop of each run.
  close([centres[0],centres[3]],[560,240],1e-9)
})

test('step: progress at the model load, the photo read and the chin read, then per candidate render, k of 25',async()=>{
  const {ctx,state,probe}=editorFor({values:{noseWidth:0,noseLength:10,tipAngle:-5},anatomy:{left:{wingFlare:15},right:{wingFlare:15}}})
  let noseRenders=0
  const counting=(...a)=>{const p=probe(...a);return {...p,render:async(m,kind)=>{if(kind==='nose')noseRenders++;return p.render(m,kind)}}}
  const texts=[]
  const progress=async(text,force)=>{texts.push([text,force])}
  const photo={rgba:null,w:800,h:800,truth:geometry([30,-20,25,-10])}
  await fitNoseToPhoto(ctx,state,{},{},{points:[{x:-.2,y:.25},{x:.2,y:-.25}]},{net:echo,probe:counting,pixels:()=>photo,progress})
  assert.deepEqual(texts.slice(0,3),[['Loading the nose models',true],["Reading the photo's nose",true],['Fitting the nose shape',true]])
  const ks=texts.slice(3).map(([t,force])=>{
    assert.equal(force,true)
    const m=/^Fitting the nose shape · (\d+)\/25$/.exec(t)
    assert.ok(m,t)
    return +m[1]
  })
  assert.ok(ks.length>4)
  assert.deepEqual(ks,ks.map((_,i)=>i+1))
  assert.equal(ks.length,noseRenders)
})

test('step: an Escape mid-fit (progress throws AbortError) rejects and still disposes the probe',async()=>{
  const {ctx,state,probe}=editorFor({values:{noseWidth:0,noseLength:10,tipAngle:-5},anatomy:{left:{wingFlare:15},right:{wingFlare:15}}})
  let disposed=0,renders=0,calls=0
  const tracked=(...a)=>{const p=probe(...a);return {render:async(...b)=>{renders++;return p.render(...b)},dispose:()=>{disposed++}}}
  // Calls: models, photo, chin, candidate 1, candidate 2 (throws).
  const progress=async()=>{if(++calls===5)throw new DOMException('Cancelled','AbortError')}
  const photo={rgba:null,w:800,h:800,truth:geometry([30,-20,25,-10])}
  await assert.rejects(fitNoseToPhoto(ctx,state,{},{},{points:[{x:-.2,y:.25},{x:.2,y:-.25}]},{net:echo,probe:tracked,pixels:()=>photo,progress}),
    {name:'AbortError'})
  assert.equal(disposed,1)
  assert.equal(renders,2) // the chin view and the first candidate; the fifth progress call stops the second
})

test('step: an Escape at the first checkpoint stops before any model bytes are read or any probe is made',async()=>{
  const {ctx,state}=editorFor({values:{noseWidth:0},anatomy:{left:{wingFlare:0},right:{wingFlare:0}}})
  const read=[],made=[]
  const progress=async text=>{if(text==='Loading the nose models')throw new DOMException('Cancelled','AbortError')}
  await assert.rejects(fitNoseToPhoto(ctx,state,{},{},{points:[{x:0,y:0}]},
    {bytesOf:async id=>{read.push(id);return new Uint8Array(1)},probe:()=>{made.push(1);return {render(){},dispose(){}}},progress}),{name:'AbortError'})
  assert.deepEqual([read,made],[[],[]])
})

// A stand-in for onnxruntime-web: sessions that count their releases; `fail` makes that model's create throw.
function fakeRuntime(fail=null){
  const log={created:[],released:[]}
  const runtime={Tensor:class{constructor(type,data,dims){Object.assign(this,{type,data,dims})}},
    InferenceSession:{create:async bytes=>{
      const id=bytes.id
      if(id===fail)throw Error('bad model '+id)
      log.created.push(id)
      return {run:async()=>({xy:{data:new Float32Array(607*2)}}),release:async()=>{log.released.push(id)}}
    }}}
  return {runtime,log}
}
const modelBytes=async id=>Object.assign(new Uint8Array(1),{id})

test('step: networks the step created are released when it ends (here: Escape after the models loaded)',async()=>{
  const {ctx,state,probe}=editorFor({values:{noseWidth:0},anatomy:{left:{wingFlare:0},right:{wingFlare:0}}})
  const {runtime,log}=fakeRuntime()
  const progress=async text=>{if(text==="Reading the photo's nose")throw new DOMException('Cancelled','AbortError')}
  await assert.rejects(fitNoseToPhoto(ctx,state,{},{},{points:[{x:0,y:0}]},{bytesOf:modelBytes,runtime,probe,progress}),{name:'AbortError'})
  assert.deepEqual(log.created,['nose-face','nose-crop','nose-chin'])
  assert.deepEqual(log.released.sort(),['nose-chin','nose-crop','nose-face'])
})

test('reader: a model that fails to load releases the sessions already created',async()=>{
  const {runtime,log}=fakeRuntime('nose-chin')
  await assert.rejects(createNet(modelBytes,runtime),/bad model nose-chin/)
  assert.deepEqual(log.created,['nose-face','nose-crop'])
  assert.deepEqual(log.released.sort(),['nose-crop','nose-face'])
})

test('step: "Loading the nose models" only once the models are installed; the check reads no model bytes',async()=>{
  const {ctx,state,probe}=editorFor({values:{noseWidth:0},anatomy:{left:{wingFlare:0},right:{wingFlare:0}}})
  for(const present of [false,true]){
    const events=[]
    const deps={installed:async ids=>{events.push('installed:'+ids.join());return present},
      bytesOf:async id=>{events.push('read:'+id);return null},probe,
      progress:async text=>{events.push('progress:'+text)}}
    const r=await fitNoseToPhoto(ctx,state,{},{},{points:[{x:0,y:0}]},deps)
    assert.deepEqual(r,{skipped:'nose models not installed'})
    assert.deepEqual(events,present?
      ['installed:nose-face,nose-crop,nose-chin','progress:Loading the nose models','read:nose-face']:
      ['installed:nose-face,nose-crop,nose-chin'])
  }
})

// noseProbe on a stand-in renderer: readRenderTargetPixels writes `frame(buf)`, the canvas is an EventTarget and
// getContext().isContextLost() reads `gl.lost`.
function probeRig({frame=buf=>{for(let i=0;i<buf.length;i++)buf[i]=i%251},onDraw=()=>{}}={}){
  const canvas=new EventTarget(),gl={lost:false},log={draws:0}
  const renderer={shadowMap:{needsUpdate:false},domElement:canvas,getContext:()=>({isContextLost:()=>gl.lost}),getRenderTarget:()=>null,setRenderTarget(){},
    clear(){},render(){log.draws++;onDraw(gl,renderer.shadowMap);renderer.shadowMap.needsUpdate=false},readRenderTargetPixels(target,x,y,w,h,buf){frame(buf)}}
  const ctx={stage:{renderer,scene:{},figure:{mesh:{matrixWorld:new Matrix4()},group:{position:new Vector3()},update(){}}},body:{jointNames:['head']}}
  // Head vertices spread over a few cm about the origin, so the views are well formed.
  const positions=new Float32Array(3*(Math.max(...Object.values(VERTEX).flat())+1)).map((_,i)=>((i*7919)%97)/1000-.05)
  return {renderer,probe:noseProbe(ctx,{look:{}},{}),model:{positions,joints:[0,0,0]},canvas,gl,log}
}

test('probe: a lost WebGL context or a blank frame is never returned as a view',async()=>{
  // Control: a drawn frame is returned.
  const ok=probeRig()
  const view=await ok.probe.render(ok.model,'nose')
  assert.equal(view.rgba.length,NATIVE*NATIVE*4)
  assert.equal(ok.probe.lost(),false)
  // Lost during the draw (gl reports it at readback).
  const during=probeRig({onDraw:gl=>{gl.lost=true}})
  await assert.rejects(during.probe.render(during.model,'nose'),{name:'RenderLost',message:'WebGL context lost'})
  // Lost and restored between two renders: the event alone marks the probe, and every later render is refused.
  const between=probeRig()
  await between.probe.render(between.model,'nose')
  between.canvas.dispatchEvent(new Event('webglcontextlost'))
  assert.equal(between.gl.lost,false,'the context is back')
  assert.equal(between.probe.lost(),true)
  const draws=between.log.draws
  await assert.rejects(between.probe.render(between.model,'nose'),{name:'RenderLost'})
  assert.equal(between.log.draws,draws,'nothing drawn on a probe that lost its context')
  // A blank frame (every pixel one value, as a lost context reads back).
  const blank=probeRig({frame:buf=>buf.fill(0)})
  await assert.rejects(blank.probe.render(blank.model,'nose'),{name:'RenderLost',message:'blank render'})
  blank.probe.dispose()
})

test('probe: blankFrame is true only when every pixel equals the first',()=>{
  assert.equal(blankFrame(new Uint8Array(16).fill(7)),true)
  assert.equal(blankFrame(Uint8Array.from([1,2,3,255,1,2,3,255,1,2,3,255])),true,'one colour, any channels')
  assert.equal(blankFrame(Uint8Array.from([1,2,3,255,1,2,3,255,1,2,4,255])),false,'last pixel differs')
  assert.equal(blankFrame(Uint8Array.from([0,0,0,0,0,0,0,1])),false,'alpha alone differs')
})

test('step: a render lost mid-fit (chin view, or a candidate) skips the nose with a notice, and still disposes the probe',async()=>{
  for(const at of [1,4]){
    const {ctx,state,probe}=editorFor({values:{noseWidth:0,noseLength:10,tipAngle:-5},anatomy:{left:{wingFlare:15},right:{wingFlare:15}}})
    let renders=0,disposed=0
    const failing=(...a)=>{const p=probe(...a);return {render:async(...b)=>{
      if(++renders===at)throw Object.assign(Error('WebGL context lost'),{name:'RenderLost'})
      return p.render(...b)},lost:()=>false,dispose:()=>{disposed++}}}
    const r=await fitNoseToPhoto(ctx,state,{},{},{points:[{x:-.2,y:.25},{x:.2,y:-.25}]},
      {net:echo,probe:failing,pixels:()=>({rgba:null,w:800,h:800,truth:geometry([30,-20,25,15])})})
    assert.deepEqual(r,{skipped:'3D view lost during the fit (WebGL context lost)',notice:true},'render '+at)
    assert.equal(disposed,1)
    assert.equal(renders,at,'the fit stops at the lost render')
  }
})

test('step: a context lost after the last render (the probe reports it) also skips, though every render returned',async()=>{
  const {ctx,state,probe}=editorFor({values:{noseWidth:0,noseLength:10,tipAngle:-5},anatomy:{left:{wingFlare:15},right:{wingFlare:15}}})
  const photo={rgba:null,w:800,h:800,truth:geometry([30,-20,25,15])}
  let lost=false
  const late=(...a)=>({...probe(...a),lost:()=>lost})
  // Control: the same fit with no loss changes the nose.
  assert.ok((await fitNoseToPhoto(ctx,state,{},{},{points:[{x:-.2,y:.25},{x:.2,y:-.25}]},{net:echo,probe:late,pixels:()=>photo})).dx)
  lost=true
  const r=await fitNoseToPhoto(ctx,state,{},{},{points:[{x:-.2,y:.25},{x:.2,y:-.25}]},{net:echo,probe:late,pixels:()=>photo})
  assert.deepEqual(r,{skipped:'3D view lost during the fit (WebGL context lost)',notice:true})
})

test('every native chin and nose draw refreshes shadows and invalidates them for the viewport',async()=>{
  const reads=[]
  const {probe,model,renderer}=probeRig({onDraw:(_,shadow)=>reads.push(shadow.needsUpdate)})
  try{
    for(const kind of ['chin','nose','nose'])await probe.render(model,kind)
    assert.deepEqual(reads,[true,true,true,true])
    assert.equal(renderer.shadowMap.needsUpdate,true)
  }finally{probe.dispose()}
})
