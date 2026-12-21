import test from 'node:test'
import assert from 'node:assert/strict'
import characters from '../../src/portrait/creator-character-data.json' with {type:'json'}
import {checkedPair,defaultEyes,editedPair,eyeGroups,eyeLimits,eyeMatches,eyePatterns,eyePresetFile,eyePresets,eyeReset,irisNumber,namedEyes,pairFor,readEyePreset} from '../../src/portrait/creator-eyes.js'

test('Eye material records cover the two defaults, all eye pairs and the local fallback',()=>{
  assert.equal(eyePatterns.length,9)
  assert.equal(eyePresets.length,12)
  assert.deepEqual(characters,{})
  assert.equal(namedEyes('asian'),undefined)
  assert.equal(pairFor({},'custom'),defaultEyes)
  for(const original of [defaultEyes,...eyePresets]){
    const pair=checkedPair(original)
    assert.ok(eyeMatches(pair,original))
    const file=eyePresetFile(pair,'A')
    assert.equal(file.format,'humanoit.eyes/1')
    assert.deepEqual(readEyePreset(JSON.stringify(file)).eyes,pair)
    assert.deepEqual(readEyePreset({...file,format:'ultrahuman.eyes/1'}),file)
    for(const eye of Object.values(pair)){
      assert.ok(irisNumber(eye.Iris.IrisPattern)>0)
      assert.deepEqual(Object.keys(eye),eyeGroups)
      for(const group of eyeGroups)assert.deepEqual(Object.keys(eye[group]),Object.keys(eyeReset[group]))
    }
  }
})
test('Creator defaults and stock pairs keep extra redness low without limiting saved eyes',()=>{
  for(const side of ['EyeLeft','EyeRight']){
    assert.equal(defaultEyes[side].Sclera.VascularityIntensity,0)
    for(const pair of eyePresets)assert.ok(pair[side].Sclera.VascularityIntensity<=.5)
  }
  const pair=editedPair(defaultEyes,'left','Sclera',{VascularityIntensity:1})
  const saved=readEyePreset(eyePresetFile(pair,'Custom')).eyes
  assert.equal(saved.EyeLeft.Sclera.VascularityIntensity,1)
  assert.equal(saved.EyeRight.Sclera.VascularityIntensity,0)
})
test('Single-eye edits are isolated and Both copies the complete left material',()=>{
  const p=checkedPair(defaultEyes)
  const old=structuredClone(p)
  const l=editedPair(p,'left','Iris',{IrisPattern:'Iris009'})
  const r=editedPair(l,'right','Iris',{IrisPattern:'Iris001'})
  assert.deepEqual(l.EyeRight,old.EyeRight)
  assert.deepEqual(l.EyeLeft,r.EyeLeft)
  assert.deepEqual(p,old)
  assert.notDeepEqual(r.EyeLeft,r.EyeRight)
  const both=editedPair(r,'both','Pupil',{Dilation:.85})
  assert.deepEqual(both.EyeLeft,both.EyeRight)
  assert.equal(both.EyeRight.Iris.IrisPattern,'Iris009')
  both.EyeRight.Iris.IrisPattern='Iris003'
  assert.equal(both.EyeLeft.Iris.IrisPattern,'Iris009')
})
test('Stock eye cards have distinct pairs, stable labels and independent tints',()=>{
  assert.equal(new Set(eyePresets.map(p=>JSON.stringify(checkedPair(p)))).size,12)
  for(const [i,p] of eyePresets.entries()){
    assert.equal(p.label,'Preset '+String(i+1).padStart(3,'0'))
    assert.notEqual(p.EyeLeft.Iris.GlobalTint,p.EyeRight.Iris.GlobalTint)
    assert.notEqual(p.EyeLeft.Iris.GlobalTint,defaultEyes.EyeLeft.Iris.GlobalTint)
  }
})
test('Reading an asymmetric saved material leaves every control intact',()=>{
  const eyes=checkedPair(defaultEyes)
  for(const group of eyeGroups)for(const [key,[min,max]] of Object.entries(eyeLimits[group])){
    eyes.EyeLeft[group][key]=Math.fround(min)
    eyes.EyeRight[group][key]=Math.fround(max)
  }
  eyes.EyeLeft.Iris.BlendMethod='Structural'
  eyes.EyeRight.Iris.IrisPattern='Iris009'
  eyes.EyeLeft.Sclera.bUseCustomTint=true
  eyes.EyeLeft.Sclera.Tint=[.1,.2,.3,1]
  const text=JSON.stringify({format:'humanoit.eyes/1',name:'Asymmetric',eyes})
  assert.equal(JSON.stringify(readEyePreset(text)),text)
})
test('The control intervals accept the endpoints and reject invalid or missing data',()=>{
  for(const group of eyeGroups)for(const [k,[lo,hi]] of Object.entries(eyeLimits[group])){
    for(const v of [lo,hi])assert.equal(editedPair(defaultEyes,'left',group,{[k]:v}).EyeLeft[group][k],v)
    for(const v of [null,undefined,NaN,Infinity,String(hi),lo-.001,hi+.001])assert.throws(()=>editedPair(defaultEyes,'left',group,{[k]:v}),/Invalid eye preset/)
  }
  assert.throws(()=>checkedPair({EyeLeft:defaultEyes.EyeLeft}),/Invalid eye preset/)
  assert.throws(()=>editedPair(defaultEyes,'left','Iris',{IrisPattern:'Iris010'}),/Invalid eye preset/)
  assert.throws(()=>readEyePreset({format:'unknown',eyes:defaultEyes}),/Invalid eye preset/)
})
