import test from 'node:test'
import assert from 'node:assert/strict'
import {digitAngles} from '../../src/extremities/angles.js'
import {footTests,footTestKeys} from '../../src/motion/foot-tests.js'
import {springProfile,supportedCurl} from '../../src/dynamics/toe-spring.js'
import {heelSink} from '../../src/dynamics/plantar.js'

test('foot test loops close exactly, including their recovery samples',()=>{
  for(const clip of Object.values(footTests)){
    const sample=clip.sampler()
    const start=sample(0)
    assert.equal((clip.frames-1)/clip.fps,clip.length)
    assert.deepEqual(sample(clip.length),start)
    assert.equal(start.springs,clip.id!=='FootCurl')
    assert.equal(sample(.001).springs,start.springs)
    assert.deepEqual(sample(clip.length+.5),sample(.5))
    for(let i=0;i<clip.frames;i++){
      const {previousLoad,shift}=sample(i/clip.fps)
      assert.ok(Math.abs(shift)<=.5)
      assert.equal(previousLoad.left+previousLoad.right,1)
    }
  }
})

test('curl pivots the bases up as the distal chain closes, heel rise releases rear support',()=>{
  const {curl,lift}=footTestKeys('FootCurl',2)
  const pose=digitAngles({toeCurl:curl,toeLift:lift})
  assert.ok(pose.indextoe_01_l[2]>0&&pose.indextoe_02_l[2]<0)
  assert.equal(footTestKeys('FootCurl',2).raise,0)
  const {raise}=footTestKeys('FootRaise',2)
  const height=.12*Math.sin(raise*Math.PI/180)
  assert.ok(height>.04)
  assert.equal(heelSink({padResponse:100},.5,height),0)
})

test('load transfer flattens passive toes and depresses the weight-bearing heel',()=>{
  const profile={toeSpring:100,padResponse:100}
  const spring=springProfile({left:profile},'left')
  const at=t=>{
    const {shift,previousLoad}=footTestKeys('FootShift',t)
    return {
      curl:supportedCurl(spring,1,.5+shift,0,.015,.008,0),
      sink:heelSink(profile,.5+shift,0,previousLoad.left)
    }
  }
  assert.ok(at(1).curl<at(3).curl)
  assert.ok(at(1).sink>at(3).sink)
  assert.ok(at(2).sink>at(0).sink)
  assert.deepEqual(at(0),at(4))
})
