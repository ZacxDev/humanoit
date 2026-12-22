import assert from 'node:assert/strict'
import test from 'node:test'
import {commands} from '../../src/automation/controls-protocol.js'
import {run} from '../../src/automation/controls.js'
import {checkedPair,defaultEyes} from '../../src/portrait/creator-eyes.js'
import {eyeLook} from '../../src/portrait/eye-settings.js'

function fixture(settings={}){
  const ctx={
    s:{engine:'epic',digits:{left:{},right:{}},detail:{},layers:[],rig:{version:1,mode:'joints'},
      look:{shade:'wire',skin:'#f8a050',...settings},head:{values:{},teeth:{},expression:{},rawExpression:{}}},
    body:{controls:[],head:{controls:[],expressions:[],rawControls:[],teethControls:[]}},
    undo:[],edit(write,phase,{panel,measure,resetFit}){
      assert.equal(phase,'commit')
      assert.equal(panel,true)
      assert.equal(measure||resetFit,false)
      this.undo.push(structuredClone(this.s))
      write(this.s)
    }
  }
  function call(name,input){
    const spec=commands[name]
    const result=run(ctx,name,spec.inputSchema.parse(input),{signal:new AbortController().signal,progress(){}})
    return spec.outputSchema.parse(result)
  }
  const list=query=>call('humanoit_list_controls',{query}).controls
  const set=(...changes)=>call('humanoit_set_controls',{changes})
  return {ctx,list,set}
}

test('color bytes use the active per-eye overrides and share one undo with skin, brow and lip edits',()=>{
  const {ctx,list,set}=fixture({eyeColor:'#aabbcc',eyeSides:{left:{eyeColor:'#010203',eyeWetness:78}}})
  const before=structuredClone(ctx.s)
  assert.deepEqual(list('iris.left.color').map(c=>c.value),[1,2,3])
  assert.deepEqual(list('iris.right.color').map(c=>c.value),[170,187,204])
  assert.deepEqual(list('baseColor').map(c=>c.value),[248,160,80])
  assert.ok(list('lipColor').every(c=>!c.readOnly&&c.step===1&&c.max===255&&c.min===0&&c.unit==='sRGB'))
  assert.deepEqual(ctx.s,before)
  set({id:'iris.left.color.b',value:0},{id:'iris.left.color.r',value:255,expected:1},
    {id:'iris.right.innerColor.r',value:0},{id:'iris.right.innerMix',value:40},
    {id:'skin.baseColor.r',value:202},{id:'skin.baseColor.b',value:122},
    {id:'appearance.browColor.b',value:170},{id:'appearance.lipColor.r',value:197},
    {id:'appearance.lipLowerColor.b',value:24},{id:'appearance.lipLowerMix',value:50})
  const {look}=ctx.s
  assert.deepEqual(ctx.undo,[before])
  assert.equal(look.shade,'studio')
  assert.equal(look.skin,'#caa07a')
  assert.equal(look.browColor,'#3923aa')
  assert.equal(look.lipColor,'#c5565f')
  assert.equal(look.lipLowerColor,'#af5618')
  assert.equal(look.lipLowerMix,50)
  assert.equal(eyeLook(look,'left').eyeColor,'#ff0200')
  assert.equal(eyeLook(look,'left').eyeWetness,78)
  assert.equal(eyeLook(look,'right').eyeColor,'#aabbcc')
  assert.equal(eyeLook(look,'right').eyeInnerColor,'#00843e')
  assert.equal(eyeLook(look,'right').eyeInnerMix,40)
  ctx.s=ctx.undo.pop()
  assert.deepEqual(ctx.s,before)
})

test('Creator uses native palette controls and converts individual sRGB bytes to linear tint components',()=>{
  const creatorEyes=checkedPair(defaultEyes)
  creatorEyes.EyeLeft.Iris.GlobalTint=[1,.12345,1,.5]
  const {ctx,list,set}=fixture({eyeSource:'creator',creatorEyes})
  const previous=structuredClone(ctx.s)
  assert.equal(list('iris.left.color.r').length,0)
  assert.equal(list('iris.left.tint.g')[0].value,99)
  assert.equal(list('iris.left.GlobalSaturation')[0].max,4)
  set({id:'iris.left.PrimaryColorU',value:.35},{id:'iris.left.SecondaryColorV',value:.67},
    {id:'iris.left.tint.r',value:128},{id:'iris.left.tint.b',value:12},{id:'iris.left.ringColor.g',value:0})
  const {look}=ctx.s
  assert.equal(look.eyeSource,'creator')
  assert.equal(look.shade,'studio')
  const iris=look.creatorEyes.EyeLeft.Iris
  assert.equal(iris.PrimaryColorU,.35)
  assert.equal(iris.SecondaryColorV,.67)
  assert.equal(iris.LimbalRingColor[1],0)
  assert.ok(Math.abs(iris.GlobalTint[0]-.2158605)<1e-6)
  assert.equal(iris.GlobalTint[1],.12345)
  assert.equal(iris.GlobalTint[3],.5)
  assert.deepEqual(list('iris.left.tint').map(c=>c.value),[128,99,12])
  assert.equal(iris.IrisPattern,creatorEyes.EyeLeft.Iris.IrisPattern)
  assert.deepEqual(look.creatorEyes.EyeRight,previous.look.creatorEyes.EyeRight)
  assert.deepEqual(ctx.undo,[previous])
})

test('stale, duplicate, unavailable or out-of-range colors reject the complete batch before commit',()=>{
  const {ctx,set}=fixture()
  const before=structuredClone(ctx.s)
  const first={id:'skin.baseColor.r',value:175}
  for(const invalid of [first,{id:'iris.left.color.r',value:2.5},{id:'iris.left.innerMix',value:101},
    {id:'appearance.browColor.b',value:256},{id:'appearance.lipColor.r',value:-1},
    {id:'iris.right.PrimaryColorU',value:.5},{id:'iris.left.color.r',value:3,expected:0}]){
    assert.throws(()=>set(first,invalid))
  }
  assert.deepEqual(ctx.s,before)
  assert.equal(ctx.undo.length,0)
  ctx.s.look.eyeSource='creator'
  ctx.s.look.creatorEyes=checkedPair(defaultEyes)
  assert.throws(()=>set(first,{id:'iris.left.color.r',value:200}),/Unknown/)
  assert.throws(()=>set(first,{id:'iris.left.PrimaryColorV',value:1.1}),/outside/)
  assert.equal(ctx.undo.length,0)
})
