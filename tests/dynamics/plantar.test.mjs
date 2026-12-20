import test from 'node:test'
import assert from 'node:assert/strict'
import {createFootContact,plantarBinding} from '../../src/extremities/foot-contact.js'
import {createPlantarField,heelSink,motionPadInputs} from '../../src/dynamics/plantar.js'

// Synthetic welded heel with five independently supported rays. Distances
// in metres, descending from the wall at positive Y to the plantar centre.
function fixture(){
  const anchor=[],offsets=[],jointIds=[]
  const jointNames=['foot_l',...['big','index','middle','ring','little'].map(id=>id+'toe_02_l')]
  function node(x,y,z,joint){
    offsets.push(jointIds.length)
    jointIds.push(joint)
    anchor.push(x,y,z)
    return anchor.length-3
  }
  function pad(x,z,id,w,h){
    return [node(x,0,z,id),node(x-w,h,z,id),node(x+w,h,z,id)]
  }
  const heel=pad(.15,-.025,0,.030,.014),ball=[],tips=[]
  for(let i=0;i<5;i++){
    ball.push(pad(.11+i*.02,.118,0,.008,.008))
    tips.push(pad(.11+i*.02,.170,i+1,.006,.005))
  }
  const other=node(-.15,0,-.025,0)
  const data={anchor:new Float32Array(anchor),offsets,jointIds,jointNames}
  const contact=createFootContact(data)
  function solve(settings,params={},lift=[]){
    const p=data.anchor.slice()
    for(const k of lift)p[k+1]+=.025
    contact.apply(p,{digits:{left:settings},left:.50,right:0,...params})
    return {p,pressure:contact.pressure.slice()}
  }
  return {heel,ball,tips,other,data,solve}
}

test('motion keys include active physical controls and retain authored toe locks',()=>{
  const pose={left:{indextoeIp:0},right:{relax:{enabled:true}}}
  assert.equal(motionPadInputs({left:{heelSoftness:75}}),undefined)
  assert.equal(motionPadInputs({left:{padResponse:0}},pose),pose)
  const copy=motionPadInputs({heelSoftness:45,left:{padResponse:60,tipSoftness:0,nailHue:45}},pose)
  assert.equal(copy.left.heelSoftness,45)
  assert.equal(copy.left.indextoeIp,0)
  assert.equal(copy.left.tipSoftness,0)
  assert.equal(copy.left.ballSoftness,100)
  assert.equal(copy.left.nailHue,undefined)
  assert.deepEqual(copy.right,pose.right)
  assert.equal(pose.left.padResponse,undefined)
})

test('only ground support drives heel sink, bounded at high compliance',()=>{
  const side={padResponse:100}
  assert.equal(heelSink({},.5),0)
  assert.equal(heelSink(side,.5,.008),0)
  assert.equal(heelSink(side,0,0,1),0)
  assert.equal(heelSink({...side,heelSoftness:0},1),0)
  assert.ok(heelSink(side,.35)<heelSink(side,.8))
  assert.ok(heelSink({...side,padRecovery:190},.25,0,1)<heelSink({...side,padRecovery:5},.25,0,1))
  assert.equal(heelSink({...side,heelSoftness:200},1),.0058)
})

test('11 independent chamber signals, raised pads release, pressure and wall deformation agree',()=>{
  const {heel,ball,tips,data,other}=fixture()
  const {groups,freedom}=plantarBinding(data,'left')
  const field=createPlantarField(data.anchor,groups,freedom)
  const p=data.anchor.slice(),pressure=new Float32Array(p.length/3)
  for(const k of [...ball[2],...tips[3]])p[k+1]+=.015
  const before=p.slice()
  const chambers=field(p,pressure,{padResponse:100},{share:.5})
  assert.equal(chambers.length,11)
  for(const [i,c] of chambers.entries()){
    assert.equal(c.travel>0,i!==3&&i!==9)
    assert.equal(c.pressure>0,i!==3&&i!==9)
  }
  assert.equal(pressure[heel[0]/3],1)
  assert.equal(pressure[ball[2][0]/3],0)
  assert.equal(pressure[tips[3][0]/3],0)
  assert.ok(p[heel[1]+1]<before[heel[1]+1])
  assert.ok(p[heel[1]]<before[heel[1]]&&p[heel[2]]>before[heel[2]])
  assert.equal(p[heel[0]+1],0)
  assert.equal(p[other],before[other])
  assert.ok(p.every((v,i)=>Number.isFinite(v)&&(i%3!==1||v>=0)))
})

test('disable restores original contacts, and settings affect only their intended bands',()=>{
  const {heel,tips,solve,data}=fixture()
  assert.deepEqual(solve(),solve({padResponse:0,heelSoftness:0,padRecovery:0}))
  const active={padResponse:100}
  const base=solve(active)
  const firm=solve({...active,heelSoftness:0})
  assert.equal(firm.p[heel[1]+1],data.anchor[heel[1]+1])
  assert.equal(firm.p[tips[0][1]+1],base.p[tips[0][1]+1])
  assert.ok(firm.p[tips[0][1]+1]<data.anchor[tips[0][1]+1])
  const lifted=solve(active,{},heel)
  assert.equal(lifted.p[heel[1]],data.anchor[heel[1]])
  assert.equal(lifted.pressure[heel[0]/3],0)
  assert.deepEqual(solve(active,{left:0}).p,data.anchor)
  assert.equal(solve({...active,padSpread:0}).p[heel[1]],data.anchor[heel[1]])
  assert.ok(solve({...active,soleFriction:0}).p[heel[1]]<solve({...active,soleFriction:200}).p[heel[1]])
  assert.deepEqual(base,solve(active))
})

test('an IK-compressed heel remains seated and is never lowered twice',()=>{
  const {heel,data}=fixture(),side={padResponse:100}
  const drop=heelSink(side,.5)
  const p=data.anchor.slice()
  for(const k of heel)p[k+1]-=drop
  const wall=p[heel[1]+1]
  createFootContact(data).apply(p,{left:.5,right:0,digits:{left:side},compression:{left:drop}})
  assert.equal(p[heel[0]+1],0)
  assert.equal(p[heel[1]+1],wall)
})

test('equal standing support fades from zero without injecting a classic gesture',()=>{
  const {heel,solve,data}=fixture()
  const mild=solve({padResponse:1},{manual:{left:{}}})
  const full=solve({padResponse:100},{manual:{left:{}}})
  const k=heel[1]+1
  assert.ok(Math.abs((data.anchor[k]-mild.p[k])/(data.anchor[k]-full.p[k])-.01)<1e-5)
  assert.ok(mild.pressure[heel[0]/3]<.011)
})

test('a change of supporting leg recovers the contour independently of its present pressure',()=>{
  const {heel,solve}=fixture()
  const options={left:.25,previousLoad:{left:.85}}
  const slow=solve({padResponse:100,padRecovery:0},options)
  const fast=solve({padResponse:100,padRecovery:200},options)
  assert.ok(slow.p[heel[1]+1]<fast.p[heel[1]+1])
  assert.equal(slow.pressure[heel[0]/3],fast.pressure[heel[0]/3])
  assert.deepEqual(solve({padResponse:100,padRecovery:0},options),slow)
})
