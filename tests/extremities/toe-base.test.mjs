import test from 'node:test'
import assert from 'node:assert/strict'
import {toeBaseSample} from '../../src/extremities/toe-base.js'
import {controlsFor} from '../../src/extremities/controls.js'
import {captureFeet,applyFeet} from '../../src/extremities/foot-presets.js'

test('fullness follows the individual roots and protects contact, sole and nail',()=>{
  for(const [j,z] of [141,146,142,134,119].entries()){
    const side=(nx,y=10,end=z+20,room=1,nail=0)=>toeBaseSample(0,y,z,nx,0,j,end,room,nail)
    assert.ok(side(1).width>0)
    assert.equal(side(1).width,-side(-1).width)
    assert.equal(side(1).x,0)
    assert.equal(side(1,0),undefined)
    assert.equal(side(1,10,z),undefined)
    assert.equal(side(1,10,z+20,0),undefined)
    assert.equal(side(1,10,z+20,1,1),undefined)
  }
})

test('the little toe curve rolls opposite sides without extending to the tip or web',()=>{
  const probe=(x,y,z)=>toeBaseSample(x,y,z,1,0,4,138,1,0)
  const back=probe(49,8,116),front=probe(49,12,120)
  assert.ok(back.x>0&&front.x>0&&back.z<0&&front.z>0)
  assert.equal(probe(38,10,119).x,0)
  assert.equal(probe(50,10,139),undefined)
  assert.equal(probe(49,0,116),undefined)
})

test('toe root edits round trip as shape settings with side overrides, without pose',()=>{
  const preset=captureFeet({digits:{toeBaseFullness:61,littleToeCurve:100,right:{littleToeCurve:0}},look:{}})
  const state={digits:{left:{},right:{}},look:{}}
  applyFeet(state,preset,'both',{pose:false})
  const side=s=>controlsFor(state.digits,s,'shape')
  assert.equal(side('left').toeBaseFullness,61)
  assert.equal(side('right').toeBaseFullness,61)
  assert.equal(side('left').littleToeCurve,100)
  assert.equal(side('right').littleToeCurve,0)
  assert.equal(controlsFor({},'left','shape'),null)
})
