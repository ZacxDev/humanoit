import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Vector3} from 'three'
import {gapPatch,skinGap} from '../../src/extremities/foot-shape-distance.js'
import {fixture} from '../extremities/toe-fixture.mjs'
import {airToes,motionToeInputs} from '../../src/dynamics/air-toes.js'
import {footsieSprings,loadToeSupport,springProfile,supportedCurl} from '../../src/dynamics/toe-spring.js'
import {createToeRelax,manualSprings} from '../../src/extremities/relax.js'

function support(count=120){
  const n=4*count*6,buf=new Float32Array(n*2)
  const meta={version:1,fps:24,stride:6,count,length:buf.byteLength,left:['f4',0,n],right:['f4',n*4,n]}
  // The second half of each cycle releases the tips.
  for(let i=0;i<2*n;i+=6){
    const down=i/6%count<count/2
    buf.set([down?.5:0,down?0:.01,.015,.007,0,0],i)
  }
  return {buf,meta,track:loadToeSupport(meta,buf.buffer)}
}

test('support metadata and sample bounds are checked before using a clip',()=>{
  const {buf,meta}=support()
  for(const bad of [{count:121},{stride:7},{version:3},{left:['f4',-4,2880]},{right:['f4',8,90]}]){
    assert.throws(()=>loadToeSupport({...meta,...bad},buf.buffer),/Invalid/)
  }
  buf[240]=NaN
  assert.throws(()=>loadToeSupport(meta,buf.buffer),/Invalid/)
})

test('the periodic toe response is seekable, damped and independent of authored bends',()=>{
  const {track}=support()
  const solve=springDamping=>footsieSprings(null,{left:{toeSpring:100,springDamping,
    bigtoeIp:0,middletoeMtp:0,ringtoeRestCurl:50,littletoeRestCurl:200}},track)
  const play=solve(100)
  assert.deepEqual(play(3,'right'),{})
  assert.deepEqual(play(0,'left'),play(5,'left'))
  const lifted=play(4,'left'),pressed=play(1,'left')
  assert.equal(lifted.bigtoeIp,undefined)
  assert.equal(lifted.middletoeIp,undefined)
  assert.ok(lifted.indextoeIp>15.9&&pressed.indextoeIp<2)
  assert.ok(lifted.littletoeIp<23&&lifted.ringtoeIp<8.1)
  assert.ok(pressed.indextoeDip<0&&lifted.indextoeDip>0)
  assert.ok(pressed.indextoeMtp>0&&lifted.indextoeMtp===0)
  assert.ok(solve(0)(2.54,'left').indextoeIp>solve(200)(2.54,'left').indextoeIp)
  assert.deepEqual(play(4,'left'),lifted)
})

test('extended support continues through five seconds and wraps all rays at the full duration',()=>{
  const {track}=support(408)
  const sample=t=>{
    const q=new Float32Array(100)
    q[88]=t<8.5?.5:0
    q[89]=t<8.5?0:.01
    return {feet:{left:q,right:q}}
  }
  const play=footsieSprings(sample,{toeSpring:100},track)
  for(const side of ['left','right']){
    const loaded=play(4,side),released=play(11,side)
    for(const id of ['bigtoe','indextoe','middletoe','ringtoe','littletoe']){
      assert.ok(loaded[id+'Ip']<released[id+'Ip'])
    }
    assert.deepEqual(play(0,side),play(17,side))
    assert.deepEqual(play(11,side),released)
  }
})

test('toe stiffness and partial support act independently of resting curvature',()=>{
  const read=(springStiffness,load,gap=0)=>supportedCurl(
    springProfile({toeSpring:100,springStiffness},'left'),1,load,gap,.015,.008,0)
  assert.ok(read(100,1)<read(100,.25)&&read(100,.25)<read(100,0))
  assert.ok(read(200,1)>read(0,1))
  assert.equal(read(200,0),read(0,0))
  assert.equal(read(100,1,.02),read(100,0))
})

test('only enabled mechanical inputs enter standing previews, retaining explicit zero locks',()=>{
  const digits={toeSpring:0,left:{toeSpring:100,indextoeDip:0,middletoeRestCurl:75,bigtoeNailWidth:14},
    right:{springStiffness:120,relax:{enabled:true}}}
  assert.deepEqual(motionToeInputs(digits,true),{
    left:{toeSpring:100,indextoeDip:0,middletoeRestCurl:75},right:{}
  })
  digits.left.toeSpring=0
  assert.equal(motionToeInputs(digits,true),undefined)
})

function actor(){
  const {body,model}=fixture()
  body.anchor=model.positions.slice()
  body.jointNames.push('foot_l','foot_r')
  model.joints=Float32Array.from([...model.joints,.02,.06,0,-.02,.06,0])
  model.restJoints=model.joints.slice()
  // Ground all the synthetic toe pads exactly.
  const shift=model.positions[13]
  for(const a of [model.positions,model.joints])for(let j=1;j<a.length;j+=3)a[j]-=shift
  model.digits={left:{toeSpring:100,indextoeIp:0},right:{}}
  const rest={positions:model.restPositions,joints:model.restJoints,rotations:model.restRotations}
  return {body,model,rest}
}

test('manual springs seat pads by joint rotation, hold locked toes and avoid a second bend during Lift or Dynamics',()=>{
  const {body,model,rest}=actor()
  const before=model.positions.slice()
  const frame=manualSprings(body)(model,rest,model.digits)
  const bend=frame.springPose.left
  assert.equal(bend.indextoeIp,undefined)
  assert.ok(bend.middletoeMtp>0&&bend.middletoeDip<0)
  assert.deepEqual(frame.positions.slice(15,30),before.slice(15,30))
  assert.deepEqual(frame.positions.slice(75),before.slice(75))
  for(let i=1;i<before.length;i+=3)assert.ok(frame.positions[i]>=-1e-8)
  assert.equal(airToes(body,frame)(frame),frame)
  const lifted=structuredClone(frame)
  for(const a of [lifted.positions,lifted.joints])for(let k=1;k<a.length;k+=3)a[k]+=.06
  const extra={}
  createToeRelax(body,model)(lifted,'left',1,{spring:springProfile(frame.digits,'left'),load:.5,
    applied:bend,moving:true},extra)
  assert.ok(Math.abs(bend.middletoeIp+extra.middletoeIp-16)<.001)
})

test('standing clips respect weight transfer, keyed channels and frame order',()=>{
  const {body,model}=actor(),play=airToes(body,model)
  model.poseEuler=new Float32Array(body.jointNames.length*3)
  model.poseEuler[body.jointNames.indexOf('ringtoe_01_l')*3+2]=.5
  const read=stance=>play({...model,stance},true).airToePose.left
  const a=read(.8),b=read(-.8)
  assert.equal(a.ringtoeIp,undefined)
  assert.equal(a.indextoeIp,undefined)
  assert.ok(a.middletoeIp<b.middletoeIp)
  assert.deepEqual(a,read(.8))
})

test('Lift limits asymmetric spring travel before a tip crosses a locked neighbouring toe',()=>{
  const {body,model}=fixture()
  const spring=springProfile({toeSpring:100,restCurl:100,middletoeIp:0},'left')
  // Put the synthetic third pad across the path of the second.
  for(let k=30;k<45;k+=3){
    model.positions[k+2]=.025+model.positions[k]-.13
    model.positions[k]=.132
    model.positions[k+1]-=.01
  }
  const play=createToeRelax(body,model)
  const patch=n=>gapPatch([0,3,6,9,12].map(i=>i+n),[0,1,4,1,2,4,2,3,4])
  const a=patch(15),b=patch(30)
  const gap=p=>skinGap(a(p),b(p),new Vector3(0,0,1),0).distance
  assert.equal(gap(play(model,'left',1,{spring,load:0}).positions),0)
  const record={}
  const guarded=play(model,'left',1,{spring,load:0,inspect:true},record)
  assert.ok(record.indextoeIp>0&&record.indextoeIp<35)
  assert.ok(gap(guarded.positions)>.00006)
  assert.deepEqual(guarded.positions.slice(30,45),model.positions.slice(30,45))
})
