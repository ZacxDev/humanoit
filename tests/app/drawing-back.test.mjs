import {test} from 'node:test'
import assert from 'node:assert/strict'
import {shapeBack,backDefinition} from '../../src/app/auto-align/drawing-back.js'
import {backSurface} from '../../src/epic/back-surface.js'
import {shapeNeck} from '../../src/survey/neck.js'
import {folded} from '../../src/precision/solve/step.js'
import {topology} from '../../src/math/mesh.js'
import {fairTorso} from '../../src/survey/fair.js'

// An open patch spanning the arm sockets, with optional paired humps. Its
// neutral material coordinates stay fixed as the fitted torso changes size.
function shoulders({sag=.1,scale=1,oneSided=false}={}){
  const anchor=[],triangles=[],points=[]
  const radius=.15*scale,shoulder=1.3*scale,h=.075*scale,cols=41
  for(let j=0;j<=10;j++)for(let i=0;i<cols;i++){
    const x=(i-20)/20,t=j/10,v=j*cols+i
    const blades=oneSided&&x<0?0:sag*(Math.sin(Math.PI*x)**2)
    anchor.push(.16*x,1.34+.12*t,-.09)
    points.push(radius*x,shoulder+h*t,radius*(.20*x*x-blades)-.06)
    if(i&&j)triangles.push(v-cols-1,v-cols,v,v-cols-1,v,v-1)
  }
  const body={anchor,triangles,jointNames:['upperarm_l','upperarm_r','neck_01']}
  const state={custom:true,targets:{},detail:{survey:{throatTop:3},localContours:{backBlend:100}},angles:{head:[4,1,-2]}}
  const base={restJoints:[radius,shoulder,0,-radius,shoulder,0,0,shoulder+h,0],restPositions:Float32Array.from(points)}
  const depth=(p,column)=>p[3*(4*cols+20+column)+2]
  return {body,state,base,depth}
}

test('drawing back rounds paired ridges with survey controls and preserves the side envelope',()=>{
  const {body,state,base,depth}=shoulders()
  const before=structuredClone({state,base})
  const out=shapeBack(body,state,base)
  const {neckBack,shoulderBlade}=out.detail.survey
  assert.ok(neckBack>0&&neckBack<=14)
  assert.ok(shoulderBlade<0&&shoulderBlade>=-12)
  assert.deepEqual({state,base},before)
  assert.equal(out.angles,state.angles)
  assert.equal(out.detail.localContours,state.detail.localContours)
  assert.equal(out.detail.survey.throatTop,3)
  const p=base.restPositions,q=p.slice()
  shapeNeck(body.anchor,q,{neckBack,shoulderBlade})
  const ridge=a=>depth(a,0)-depth(a,8)
  assert.ok(ridge(q)<ridge(p)*.4)
  const profile=a=>Math.min(...Array.from({length:21},(_,i)=>depth(a,i)))
  assert.ok(Math.abs(profile(p)-profile(q))<.003)
  assert.equal(folded(body.triangles,p,q,p.length/3),false)
  assert.equal(shapeBack(body,out,{...base,restPositions:q}),out)
})

test('the correction scales with horizontal and vertical skeletal dimensions',()=>{
  const fit=scale=>{
    const {body,state,base}=shoulders({scale,sag:.075})
    return shapeBack(body,state,base).detail.survey
  }
  const a=fit(.6),b=fit(1)
  for(const key of ['neckBack','shoulderBlade'])
    assert.ok(Math.abs(a[key]-.6*b[key])<.11,key)
})

test('rounded backs, unilateral ridges, incomplete sections and artist pins stay untouched',()=>{
  for(const opts of [{sag:0},{oneSided:true}]){
    const {body,state,base}=shoulders(opts)
    assert.equal(shapeBack(body,state,base),state)
  }
  const {body,state,base}=shoulders()
  for(const s of [{...state,custom:false},{...state,targets:{9:30}},{...state,targets:{21:40}}])
    assert.equal(shapeBack(body,s,base),s)
  assert.equal(shapeBack({...body,triangles:[]},state,base),state)
  assert.equal(shapeBack({...body,jointNames:['head']},state,base),state)
  assert.equal(shapeBack(body,state,{}),state)
  const estimated={...state,targets:{9:30,21:40},fitTargets:{9:30,21:40}}
  assert.notEqual(shapeBack(body,estimated,base),estimated)
})

test('first fit anticipates contour smoothing exactly once and respects saturated controls',()=>{
  const {body,state,base}=shoulders()
  body.topology=topology(body.anchor.length/3,body.triangles)
  const p=base.restPositions.slice(),original=p.slice()
  fairTorso(body,p,0,0,0,1)
  const initial={...state,detail:{survey:state.detail.survey}}
  const before=shapeBack(body,initial,base)
  const after=shapeBack(body,state,{...base,restPositions:p})
  assert.notEqual(before,initial)
  assert.deepEqual(before.detail.survey,after.detail.survey)
  assert.deepEqual(base.restPositions,original)
  const limited={...state,detail:{...state.detail,survey:{neckBack:14,shoulderBlade:-12}}}
  assert.equal(shapeBack(body,limited,base),limited)
})

test('the back fit reads transverse relief and lumbar curvature without moving authored planes or joints',()=>{
  const body={jointNames:['upperarm_l','upperarm_r','thigh_l'],triangles:[],anchor:[]}
  const restJoints=[.15,1.3,0,-.15,1.3,0,.08,.9,0],restPositions=[]
  const state={detail:{localContours:{cap:.25,lumbarFill:-1}}}
  // A flat transverse patch with a pronounced hollow below the ribs.
  for(let r=0;r<=60;r++)for(let c=0;c<=40;c++){
    const v=r/50,x=.15*(c-20)/20,y=.9+.4*v,k=r*41+c
    body.anchor.push(x,y,-.085)
    restPositions.push(x,y,-.047+.014*Math.exp(-(((v-.345)/.08)**2))-.035*v)
    if(r&&c)body.triangles.push(k-42,k-41,k,k-42,k,k-1)
  }
  const input={restJoints,restPositions},original=structuredClone(input)
  const result=backDefinition(body,state,input)
  const values=result.detail.localContours
  assert.equal(values.cap,.25)
  assert.equal(values.lumbarFill,-1)
  assert.ok(values.bladeRelief>3&&values.bladeRelief<=5)
  assert.ok(values.spineRelief>1&&values.spineRelief<=2.4)
  assert.ok(values.ribSweep>0&&values.ribSweep<=3)
  assert.deepEqual(input,original)
  assert.equal(backDefinition(body,result,input),result)
  const mesh=restPositions.slice()
  backSurface(body,restJoints,mesh,values)
  const diff=(r,c)=>mesh[3*(41*r+c)+2]-restPositions[3*(41*r+c)+2]
  assert.ok(diff(51,20)-diff(51,27)>.003)
  assert.ok(diff(20,20)-diff(20,23)>.001)
  for(let i=0;i<mesh.length;i+=3){
    assert.equal(mesh[i],restPositions[i])
    assert.equal(mesh[i+1],restPositions[i+1])
  }
  for(let r=0;r<=60;r++){
    assert.equal(diff(r,0),0)
    for(let c=1;c<=20;c++)assert.ok(Math.abs(diff(r,c)-diff(r,40-c))<1e-9)
  }
  assert.equal(folded(body.triangles,restPositions,mesh,mesh.length/3),false)
  const front={...body,anchor:body.anchor.map((n,i)=>i%3===2?-n:n)}
  const flat=restPositions.slice()
  backSurface(front,restJoints,flat,values)
  assert.deepEqual(flat,restPositions)
  assert.equal(backDefinition(front,state,input),state)
})
