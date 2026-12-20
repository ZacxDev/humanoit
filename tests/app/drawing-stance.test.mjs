import {test} from 'node:test'
import assert from 'node:assert/strict'
import {refineStance} from '../../src/app/auto-align/drawing-stance.js'
import {shinResiduals,shinTrace} from '../../src/app/auto-align/drawing-leg.js'
import {drawingProjection} from '../../src/app/auto-align/drawing-camera.js'

// A pair of ribbons plus heel and toe contact points on a synthetic rig.
// Its oblique local axes couple forward flexion and sideways drift.
function setup(direction=1){
  const state={pose:'relaxed',amount:100,angles:{hand_l:[2,1,0],pelvis:[1,0,0]},detail:{test:1}}
  const names=['calf_l','calf_r','foot_l','foot_r']
  const rotations=names.flatMap(()=>[0,0,0,1])
  const levels=[.9,.5,.07]
  const triangles=[]
  for(const i of [0,8])for(const a of [i,i+2])triangles.push(a,a+1,a+2,a+1,a+3,a+2)
  function fitIdentity(_,s){
    const positions=[],joints=new Array(12).fill(0)
    for(const [j,suffix] of ['_l','_r'].entries()){
      const sign=j?-1:1,thigh=s.angles['thigh'+suffix]??[0,0,0],calf=s.angles['calf'+suffix]??[0,0,0]
      let x=.09*sign,z=0
      for(const [k,y] of levels.entries()){
        if(k){
          const a=thigh[2]+(k>1?calf[2]:0),b=thigh[1]+(k>1?calf[1]:0)
          x+=sign*(.001*a-.007*b)
          z+=.0075*a
          const id=j+2*(k-1)
          joints[3*id]=x;joints[3*id+1]=y;joints[3*id+2]=z
        }
        positions.push(x,y,z+.05,x,y,z-.05)
      }
      positions.push(x,0,z-.05,x,0,z+.15)
    }
    return {positions,joints,rotations,restRotations:rotations}
  }
  const body={triangles,jointNames:names,anchor:fitIdentity(false,state).positions}
  const h=1000,w=400,stature=1.8,g=new Uint8Array(w*h).fill(215),rows=[]
  for(let j=0;j<h;j++){
    const y=(950-j-.5)/500
    const gap=.024*Math.min(1,(.9-y)/.4)
    const lo=Math.round(w/2-500*(.05+gap/2)),hi=w-lo
    rows.push([[lo,hi]])
    g.fill(190,j*w+lo,j*w+hi)
    const edge=direction>0?lo+Math.round(gap*500):hi-1-Math.round(gap*500)
    for(const x of [lo,hi-1,edge])g[j*w+x]=70
  }
  const offset={x:0,y:0,z:0},origin={x:0,y:0},placement={x:0,y:-.1,height:2}
  const side={side:true,angle:'Side',placement,stature,offset,ink:{g,w,h,origin,stature},mask:{rows},score:()=>.94}
  const front={angle:'Front',marks:[],pointFor:()=>drawingProjection('Front',null,offset),score:()=>.95}
  const ctx={body,fitIdentity},views=[front,side]
  return {ctx,state,side,front,views,run:()=>refineStance(ctx,state,views,async()=>{})}
}

test('a mirrored step exposes the far shin without moving the pelvis, arms or leg centres sideways',async()=>{
  for(const direction of [1,-1]){
    const {ctx,state,side,run}=setup(direction),initial=structuredClone(state)
    const rows=shinTrace(side),before=ctx.fitIdentity(false,state)
    const result=await run(),after=ctx.fitIdentity(false,result)
    const rms=m=>{
      const residual=shinResiduals(side,m,ctx.body,rows)
      assert.equal(residual.length,rows.length)
      return Math.sqrt(residual.reduce((s,v)=>s+v*v,0)/residual.length)
    }
    assert.ok(rms(before)>20&&rms(after)<1.5)
    for(let j=0;j<4;j++)assert.ok(Math.abs(before.joints[j*3]-after.joints[j*3])<.00025)
    const {thigh_l:t,calf_l:c,foot_l:f}=result.angles
    assert.equal(Math.sign(t[2]),-direction)
    assert.ok(Math.abs(t[1])>.1)
    for(const i of [1,2])assert.ok(Math.abs(t[i]+c[i]+f[i])<1e-6)
    assert.deepEqual(result.angles.hand_l,state.angles.hand_l)
    assert.deepEqual(result.angles.pelvis,state.angles.pelvis)
    assert.equal(result.detail,state.detail)
    assert.deepEqual(state,initial)
  }
})

test('a step needs stable ink, two supported feet, and unchanged frontal alignment',async()=>{
  for(const risk of ['blank','raised','lift','drift','stride','ambiguous']){
    const {ctx,state,side,front,views,run}=setup()
    if(risk==='blank')side.ink.g.fill(175)
    if(risk==='stride')state.angles.thigh_l=[0,0,12]
    if(risk==='drift')front.score=m=>Math.abs(m.joints[2])>.000001?.88:.98
    if(risk==='ambiguous')views.shift()
    if(risk==='raised'||risk==='lift'){
      const build=ctx.fitIdentity
      ctx.fitIdentity=(_,s)=>{
        const m=build(false,s)
        if(risk==='raised'||s.angles.thigh_l?.[2])m.positions[3*7+1]=.016
        return m
      }
    }
    assert.equal(await run(),state,risk)
  }
})
