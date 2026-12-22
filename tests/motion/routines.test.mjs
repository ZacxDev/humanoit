import test from 'node:test'
import assert from 'node:assert/strict'
import {read,rig} from '../../scripts/qa/shape.mjs'
import {readHead} from '../../src/head/archive.js'
import {loadClip as get} from '../../src/motion/clip.js'
import {routines,loadRoutine} from '../../src/motion/routines.js'
import {animateIdentity} from '../../src/motion/frame.js'
import {createDynamics} from '../../src/dynamics/engine.js'
import {calculate,project} from '../../src/app/models.js'

const standard=await loadRoutine('standard',get)
const maxDiff=(a,b)=>a.reduce((max,v,i)=>Math.max(max,Math.abs(v-b[i])),0)

test('routines blend expressions independently and return to the original idle at the seam',async()=>{
  const {raw}=await readHead({bytes:await read('public/head/model-v1.bin')})
  const options={rig:{jointNames:['pelvis','head'],head:{rawControls:raw}}}
  const idle=(await get('Idle')).sampler({...options,animateEyes:false})
  for(const id of Object.keys(routines)){
    const clip=await loadRoutine(id,get,raw)
    const a=clip.sampler(options),b=clip.sampler(options)
    const first=a(0),last=b(clip.length)
    assert.equal(first.stance,last.stance)
    assert.equal(clip.length,5)
    assert.deepEqual(first.raw,idle(.8).raw)
    assert.deepEqual(first.rotations,last.rotations)
    assert.deepEqual(first.translations,last.translations)
    assert.deepEqual(first.raw,last.raw)
    const pose=a(3.5),base=idle(4.3)
    assert.deepEqual(pose.rotations,base.rotations)
    assert.ok(pose.raw.every(x=>x>=0&&x<=1))
    if(id==='quiet')assert.equal(pose.raw[raw.indexOf('mouthCornerPullL')],base.raw[raw.indexOf('mouthCornerPullL')])
    else assert.ok(maxDiff(pose.raw,base.raw)>.1)
  }
})

test('idle eye cues are reproducible for out-of-order sections including the loop boundary',async()=>{
  const {raw}=await readHead({bytes:await read('public/head/model-v1.bin')})
  const options={rig:{jointNames:['pelvis','head'],head:{rawControls:raw}}}
  const clip=await loadRoutine('standard',get,raw)
  const sample=clip.sampler(options),plain=standard.sampler(options),other=clip.sampler(options)
  const blink=raw.indexOf('eyeBlinkL'),right=raw.indexOf('eyeLookRightL'),left=raw.indexOf('eyeLookLeftL')
  let closure=0,look=0,pupil=0
  for(let i=0;i<50;i++){
    const t=i/10,a=sample(t),b=plain(t)
    closure=Math.max(closure,a.raw[blink]-b.raw[blink])
    look=Math.max(look,Math.abs(a.raw[right]-a.raw[left]-b.raw[right]+b.raw[left]))
    pupil=Math.max(pupil,Math.abs(a.pupil))
    assert.deepEqual(a.raw,other(t+clip.length).raw)
  }
  assert.ok(closure>.45&&look>.1&&pupil>.005)
  assert.deepEqual(sample(0).raw,other(clip.length).raw)
})

test('standing transfer keeps feet down on different fits and deforms the loaded side independently',async()=>{
  const body=await rig()
  for(const preset of ['asian','neutral']){
    const s=project(preset),model=calculate(body,s),before=model.positions.slice()
    const player=animateIdentity(body,model,s,standard,{ground:false})
    const sim=createDynamics(body,model)
    let first
    for(const [t,side] of [[0,0],[.4,0],[2.2,1],[2.8,1],[4.7,0],[standard.length,0]]){
      const source=player.pose(t,true)
      const firm=sim.step(source,{legs:0},{},t).positions.slice()
      const frame=sim.step(source,{},{},t)
      const {loads,feet}=frame.dynamics
      assert.ok(loads[side]>1.25&&loads[1-side]<.75)
      assert.ok(Math.abs(loads[0]+loads[1]-2)<1e-6)
      assert.ok(feet[side].compression>feet[1-side].compression)
      assert.ok(frame.positions.every(Number.isFinite))
      const settle=['l','r'].map(s=>{
        const foot=sim.regions.feet.filter(i=>sim.ids.side[i]===s)
        const floor=Math.min(...foot.map(i=>frame.positions[3*i+1]))
        assert.ok(floor>=0&&floor<.0005)
        return Math.max(...sim.regions.legs.filter(i=>sim.ids.side[i]===s&&body.regions.thigh[i]>.8)
          .map(i=>firm[i*3+1]-frame.positions[i*3+1]))
      })
      assert.ok(settle[side]>settle[1-side]+.0008)
      if(t===0)first=frame.positions.slice()
      if(t===standard.length)assert.ok(maxDiff(first,frame.positions)<.002)
    }
    assert.deepEqual(model.positions,before)
  }
})
