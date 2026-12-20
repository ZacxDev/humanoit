// Browser side of the P3 nose fitter (server.mjs), served by the dev server
// and imported into editor.html (window.humanoit) after scripts/synth/page.js
// setup().
//
//  views(override, kinds): render one character state as the network reads it:
//    'normal' (the face crop), 'nose' and 'chin' (the native P2c/P2d views of
//    the same scene), without write-time degradation (augment off).
//  guard(start) / check(id, sliders): the product's face-control protections
//    (auto-align/controls.js faceControls valid): no pinned point displaced,
//    no triangle folded against the start, and no fold in the motion-guard
//    poses (blink, smile, jaw open, rest).
//  product(bytes, start): today's product face fit on a photo, headless, as
//    match-image/index.js runs it for a front close-up: detect, classify,
//    plan, the head step (turn and tilt), then the 'face' step through
//    computeAlign with the photo's own fit targets. The expression is given
//    (the start state's), not read.
import {render,worldPoints} from '../page.js'
import {applySliders} from '../sample.js'
import {sliders as sliderParams,protectedPoints,displaced,motionGuard} from '../../../src/precision/solve/parameters.js'
import {folded} from '../../../src/precision/solve/step.js'
import {defaults,faceTargets} from '../../../src/app/match-image/index.js'
import {classify} from '../../../src/app/match-image/classify.js'
import {planMatch} from '../../../src/app/match-image/plan.js'
import {headlessPair} from '../../../src/app/match-image/pair.js'

let F
export function init({named,mirror,ids}){
  const ctx=window.humanoit
  // Same neutral head and slider list as scripts/synth/page.js setup().
  const neutral=structuredClone(ctx.s.head),params=sliderParams(neutral)
  const vi=k=>ids.indexOf(named[k])
  const view=centre=>({centre,ex0:vi('eyeOuter'),ex1:mirror[vi('eyeOuter')],side:1.45,margin:1.6})
  F={ctx,neutral,params,guards:new Map(),
    kinds:{normal:null,nose:view([vi('nasion'),vi('noseBase')]),chin:view([vi('chin')])}}
  return {params:params.length}
}

// override: page.js render override ({sliders, expression, camera, look, realismSeed, angles}).
// Every export takes ONE argument object (server.mjs passes its args that way).
// augment/noiseSeed (P3b avg4 and oracle modes): write-time degradation on, sensor noise from noiseSeed.
export async function views({override,kinds=['normal','nose','chin'],augment=false,noiseSeed=null}){
  if(!override?.sliders||!override.camera)throw Error('views: override with sliders and camera required')
  const out={},gl=F.ctx.stage.renderer.getContext()
  for(const k of kinds){
    // A lost or degraded GPU context renders blank frames with valid labels: fail loudly instead.
    if(gl.isContextLost())throw Error('WebGL context lost')
    const r=await render(0,{override,noseView:F.kinds[k],augment,noiseSeed})
    if(gl.isContextLost())throw Error('WebGL context lost')
    out[k]={image:r.image,camera:r.camera,labels:r.labels}
  }
  return out
}

// P3b camera fit: world-space labelled vertices and orbit pivot of a candidate state (no drawing).
export function world({override}){
  if(!override?.sliders)throw Error('world: override with sliders required')
  return worldPoints(0,{override})
}

function stateOf(sliders,expression,angles){
  const {ctx,neutral,params}=F
  return {...ctx.s,head:{...applySliders(neutral,params,sliders),expression},angles:{...ctx.s.angles,...angles}}
}

// Register the protections for one fit, anchored at its start state.
export function guard({id,sliders,expression={},angles={}}){
  const {ctx}=F,rig=ctx.body.head
  const state=stateOf(sliders,expression,angles)
  const start=ctx.fitIdentity(false,state).head.anchor.slice()
  F.guards.set(id,{start,pins:protectedPoints(rig,state.head),safe:motionGuard(rig,ctx.body,state.head,true),expression,angles})
  return {pins:F.guards.get(id).pins.length}
}

export function check({id,sliders}){
  const {ctx}=F,g=F.guards.get(id)
  const s=stateOf(sliders,g.expression,g.angles)
  const anchor=ctx.fitIdentity(false,s).head.anchor
  const pin=g.pins.some(i=>displaced(g.start,anchor,i)),fold=folded(ctx.body.triangles,g.start,anchor),motion=!g.safe(s.head)
  return {ok:!pin&&!fold&&!motion,pin,fold,motion}
}

// A head's slider values, keyed like sample.js specs (key or key:side).
export function slidersOf(head){
  const out={}
  for(const p of F.params){
    const id=p.key+(p.side?':'+p.side:'')
    const v=p.shape?head.values?.[p.key]:head.anatomy?.[p.side??'left']?.[p.key]
    if(v)out[id]=v
  }
  return out
}

export async function product({jpeg,sliders,expression={},detectOnly=false,readExpression=false}){
  const {ctx}=F
  const url=URL.createObjectURL(new Blob([Uint8Array.from(atob(jpeg),c=>c.charCodeAt(0))],{type:'image/jpeg'}))
  const image=new Image()
  image.src=url
  try{
    await image.decode()
    const t0=performance.now()
    const found=await defaults.detect(image)
    const classified=classify(found)
    if(!classified.person||!found.face)return {skipped:'no face: '+(found.error??'not classified')}
    const plan=planMatch(classified,{engine:ctx.s.engine})
    const head=plan.steps.find(s=>s.region==='head'),face=plan.steps.find(s=>s.region==='face')
    const detected={yaw:classified.face?.yaw??null,band:classified.face?.band??null,head:head?.angles??null,
      expression:plan.steps.find(s=>s.region==='expression')?.values??null}
    if(detectOnly)return {detected}
    if(!face)return {skipped:'no face step: '+plan.notes.join('; '),detected}
    let state={...ctx.snapshot(),...stateOf(sliders,expression,{})}
    // readExpression (real photos): the expression step as matchImage applies it, read from the photo.
    const exprStep=plan.steps.find(s=>s.region==='expression')
    if(readExpression&&exprStep)state={...state,head:{...state.head,expression:{...exprStep.values},rawExpression:{}}}
    // The head step as matchImage applies it: turn and tilt, keep the pitch.
    if(head)state={...state,angles:{...state.angles,head:[head.angles.yaw,head.angles.roll,state.angles.head?.[2]??0]}}
    const pair=headlessPair(image,face.angle,true,{height:defaults.bodyHeight(ctx)})
    const fit=await defaults.compute(ctx,[pair],true,face.scope,{base:state,progress:async()=>{},visibleJoints:plan.visibleJoints,
      mouthAware:!!face.mouthAware,...(face.angle==='Front'?faceTargets(found.face):{})})
    const outcome=fit?.outcome
    if(!outcome?.state)return {skipped:'face fit: '+(outcome?.error||outcome?.unchanged||'no result'),detected}
    return {detected,sliders:slidersOf(outcome.state.head),expression:outcome.state.head.expression??{},
      angles:outcome.state.angles??{},changed:fit.results?.[0]?.changed??null,seconds:+((performance.now()-t0)/1000).toFixed(1)}
  }finally{URL.revokeObjectURL(url)}
}
