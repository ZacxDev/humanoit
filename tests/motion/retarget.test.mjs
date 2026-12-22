import test from 'node:test'
import assert from 'node:assert/strict'
import {Euler,Matrix4,Quaternion,Vector3} from 'three'
import {rig} from '../../scripts/qa/shape.mjs'
import {loadEpicPresets} from '../../src/presets/epic.js'
import {calculate,project} from '../../src/app/models.js'
import {loadClip,clips} from '../../src/motion/clip.js'
import {profile} from '../../src/motion/retarget-data.js'
import {createRetargeter,prepareRetargetPass} from '../../src/motion/retarget.js'

const b=await rig()
const library=await loadEpicPresets(b)
const ids=profile.source.map(([name])=>b.jointNames.indexOf(name))
const channelCount=b.jointNames.length*9
const clip=await loadClip('Idle')
const sample=clip.sampler({rig:b})

async function target(name){
  const m=name.startsWith('ue:')?await library.load(name):calculate(b,project(name))
  return {joints:m.restJoints.slice(),rotations:m.restRotations.slice()}
}

// Independent reconstruction through matrices. This exercises the public
// delta format, not just the solver's intermediate world transforms.
function reconstruct(rest,d){
  const bind=[],pose=[]
  const scale=new Vector3(1,1,1),p=new Vector3(),r=new Quaternion()
  for(const i of ids){
    bind[i]=new Matrix4().compose(p.fromArray(rest.joints,i*3),r.fromArray(rest.rotations,i*4).normalize(),scale)
    const parent=b.parents[i]
    const local=bind[i].clone()
    if(parent>=0)local.premultiply(bind[parent].clone().invert())
    const pos=new Vector3().setFromMatrixPosition(local)
    pos.add(new Vector3().fromArray(d,i*9))
    const rotation=new Euler(d[i*9+3],d[i*9+4],d[i*9+5],'ZYX')
    local.multiply(new Matrix4().makeRotationFromEuler(rotation))
    local.setPosition(pos)
    pose[i]=parent<0?local:local.premultiply(pose[parent])
  }
  return pose
}

test('The retargeting preview uses the expected joints, chains, limb targets and solver settings',()=>{
  assert.equal(ids.length,64)
  assert.ok(ids.every(i=>i>=0))
  assert.equal(new Set(ids).size,64)
  assert.equal(profile.chains.length,28)
  assert.equal(profile.order.length,18)
  assert.deepEqual(profile.pins.map(chain=>chain.at(-1)),['ball_l','hand_l','ball_r','hand_r'])
  assert.equal(profile.subIterations,20)
  assert.equal(profile.iterations,20)
  assert.equal(Object.keys(profile.hinges).length,4)
})

test('zero deltas preserve fitted anatomy despite different source and target proportions',async()=>{
  const rotations=new Float32Array(b.jointNames.length*4)
  for(let i=3;i<rotations.length;i+=4)rotations[i]=1
  const translations=new Float32Array(b.jointNames.length*3)
  for(const key of ['asian','neutral']){
    const rest=await target(key)
    const solve=createRetargeter(b,rest)
    const d=solve(rotations,translations,new Float64Array(channelCount))
    assert.ok(d.every(value=>Math.abs(value)<1e-7),key+' shifted at rest')
  }
})

test('all bundled body tracks have unit scale at every retargeted joint',async()=>{
  let count=0
  for(const id of Object.keys(clips)){
    const c=await loadClip(id)
    if(!c.body)continue
    count++
    const sample=c.sampler({rig:b})
    for(let frame=0;frame<c.frames;frame++){
      const {scales}=sample(frame/c.fps)
      for(const i of ids)for(let k=3*i;k<3*i+3;k++)assert.equal(scales[k],1)
    }
  }
  assert.equal(count,1)
})

test('reconstructed Idle transforms match the world-space IK result',async()=>{
  const d=new Float64Array(channelCount)
  for(const key of ['asian','neutral']){
    const rest=await target(key),solve=createRetargeter(b,rest),pass=prepareRetargetPass(b,rest)
    for(const t of [0,1.78,12.3,26.1,clip.length]){
      const f=sample(t)
      assert.equal(solve(f.rotations,f.translations,d.fill(0)),d)
      const world=reconstruct(rest,d)
      pass.fk(f.rotations,f.translations)
      pass.ik()
      for(const bone of pass.bones){
        if(!bone.body&&!bone.effector)continue
        const m=world[bone.i]
        const mm=new Vector3().setFromMatrixPosition(m).multiplyScalar(100).distanceTo(bone.worldT)*10
        const deg=new Quaternion().setFromRotationMatrix(m).normalize().angleTo(bone.worldQ.clone().normalize())*180/Math.PI
        assert.ok(mm<.0001,key+' '+bone.name+' position error '+mm+' mm')
        assert.ok(deg<.0001,key+' '+bone.name+' angle error '+deg+' degrees')
      }
    }
  }
})

test('seek order, pose history and secondary source channels do not change a frame',async()=>{
  const rest=await target('asian')
  const solve=createRetargeter(b,rest)
  const d=new Float64Array(channelCount)
  const run=t=>{
    const x=sample(t)
    return solve(x.rotations,x.translations,d.fill(0)).slice()
  }
  const t=621.42/clip.fps,first=run(t)
  for(const time of [0,17.73,clip.length,2.19,5.39])run(time)
  assert.deepEqual(run(t),first)
  const x=sample(t)
  const otherR=x.rotations.slice(),otherT=x.translations.slice()
  for(let i=0;i<b.jointNames.length;i++)if(!ids.includes(i)){
    otherR.fill(NaN,i*4,i*4+4)
    otherT.fill(NaN,i*3,i*3+3)
    assert.ok(first.slice(i*9,i*9+9).every(v=>v===0))
  }
  assert.deepEqual(solve(otherR,otherT,d.fill(0)),first)
  for(const i of ids){
    if(i!==1)assert.ok(first.slice(i*9,i*9+3).every(v=>v===0))
    assert.ok(first.slice(i*9+6,i*9+9).every(v=>v===0))
  }
})

test('all Idle keys are finite, all four solved limb lengths stay fixed',async()=>{
  const rest=await target('asian')
  const stage=prepareRetargetPass(b,rest)
  const solve=createRetargeter(b,rest)
  const d=new Float64Array(channelCount)
  const segments=profile.pins.flatMap(names=>names.slice(1).map(name=>stage.byName[name]))
  let peak=0
  for(let frame=0;frame<clip.frames;frame++){
    const x=sample(frame/clip.fps)
    solve(x.rotations,x.translations,d.fill(0))
    assert.ok(d.every(Number.isFinite))
    stage.fk(x.rotations,x.translations)
    stage.ik()
    for(const name of ['foot_l','foot_r','ball_l','ball_r']){
      const bone=stage.byName[name]
      assert.ok(bone.worldT.distanceTo(bone.refT)<1e-8)
      assert.ok(bone.worldQ.angleTo(bone.refQ)<1e-6)
    }
    for(const bone of segments){
      const now=bone.worldT.distanceTo(bone.parent.worldT),ref=bone.offset.length()
      peak=Math.max(peak,Math.abs(now-ref))
    }
  }
  assert.ok(peak<1e-8,'stretch in centimetres '+peak)
})

test('a mismatched skeleton or sample fails before writing channels',async()=>{
  const rest=await target('neutral')
  const bad={...b,jointNames:b.jointNames.slice()}
  bad.jointNames[0]='missing_root'
  assert.throws(()=>createRetargeter(bad,rest),/hierarchy/)
  assert.throws(()=>createRetargeter({...b,jointBase:undefined},rest),/dimensions/)
  assert.throws(()=>createRetargeter(b,{...rest,joints:new Float32Array(3)}),/dimensions/)
  const solve=createRetargeter(b,rest),d=new Float64Array(channelCount)
  assert.throws(()=>solve([],[],d),/track/)
  assert.throws(()=>solve([],[],[]),/output/)
  assert.ok(d.every(x=>x===0))
})
