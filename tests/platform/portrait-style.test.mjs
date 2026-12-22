import test from 'node:test'
import assert from 'node:assert/strict'
import {options,names,variant} from '../../scripts/fit/portrait-style.mjs'

const base={
  head:{preset:'neutral',lashes:'default',values:{eyeSize:-1},anatomy:{left:{lidUpper:4}}},
  look:{skin:'#cc8866',faceMap:'synthetic',eyeIris:20,eyeSides:{left:{eyeIris:15,eyeRing:60}},
    creatorLashes:{UpperLength:.6},creatorMakeup:{Eyes:{Type:'ThinLiner'}}},
  lighting:{light:'softbox',fillPower:90}
}

test('accept local editor, original source, optional head replacement and front comparison',()=>{
  const args=['input.recipe.json','--reference','ref.png','--out','private','--head','head.face.json','--compare-front']
  const opt=options(args,'http://127.0.0.1:5848/editor')
  assert.equal(opt.origin,'http://127.0.0.1:5848')
  assert.equal(opt.head,'head.face.json')
  assert.equal(opt['compare-front'],true)
  assert.throws(()=>options(args,'https://example.org'),/loopback/)
  assert.throws(()=>options(args.slice(1),'http://localhost'),/Usage/)
})
test('avoid filename collisions, path traversal and unbounded batches',()=>{
  assert.deepEqual(names({}),[])
  assert.throws(()=>names({Skin:{}},['skin']),/duplicate/)
  assert.deepEqual(names({less_liner:{},low2:{}}),['less_liner','low2'])
  for(const input of [null,[],{baseline:{}},{Reference:{}},{'../bad':{}},{Low:{},low:{}},
    {one:{},two:{},three:{},four:{},five:{},six:{},seven:{}}])assert.throws(()=>names(input))
})
test('independent alternatives retain the map and every untouched setting',()=>{
  const first=variant(base,{look:{creatorLashes:{Melanin:.5},creatorMakeup:{Eyes:{Opacity:.4}},eyeIris:34},
    head:{values:{eyeOpen:12},anatomy:{right:{lidUpper:4}}}})
  const second=variant(base,{lighting:{fillPower:40}})
  assert.equal(first.look.creatorLashes.UpperLength,.6)
  assert.equal(first.look.creatorMakeup.Eyes.Type,'ThinLiner')
  assert.equal(first.look.creatorMakeup.Eyes.Opacity,.4)
  assert.equal(first.look.eyeIris,34)
  assert.deepEqual(first.look.eyeSides,{left:{eyeRing:60}})
  assert.equal(first.look.faceMap,'synthetic')
  assert.deepEqual(first.head.anatomy,{left:{lidUpper:4},right:{lidUpper:4}})
  assert.deepEqual(first.head.values,{eyeSize:-1,eyeOpen:12})
  assert.deepEqual(second.look,base.look)
  assert.deepEqual(second.head,base.head)
  assert.equal(second.lighting.fillPower,40)
  assert.equal(base.lighting.fillPower,90)
  assert.equal(base.look.eyeSides.left.eyeIris,15)
})
test('reject unsupported, null, misspelled or invalid settings before rendering',()=>{
  for(const patch of [{},{look:null},{look:{skin:'#GG8800'}},{look:{skinBodySpots:5}},{look:{skinFlush:101}},
    {look:{faceMap:'x'}},{head:{preset:'other'}},{head:{anatomy:{left:{lidUpper:-101}}}},
    {look:{creatorLashes:{upperlength:.4}}},{look:{creatorMakeup:{Eyes:{Opacity:null}}}},
    {look:{creatorMakeup:{Eyes:{Type:'unsupported'}}}},{head:{values:{eyeSize:101}}},{lighting:{light:'unknown'}},
    {lighting:{keyElevation:100}},JSON.parse('{"look":{"__proto__":{"skin":1}}}')])
    assert.throws(()=>variant(base,patch))
})
test('prevent inactive eye and lash controls from masquerading as a style edit',()=>{
  const creator=structuredClone(base)
  Object.assign(creator.look,{eyeSource:'creator',creatorEyes:{}})
  assert.throws(()=>variant(creator,{look:{eyeIris:12}}),/studio/)
  assert.equal(variant(creator,{look:{eyeIris:12,eyeSource:'studio'}}).look.eyeSource,'studio')
  const card=variant(base,{head:{lashes:'LongCurl'},look:{creatorLashes:{bEnableGrooms:false}}})
  assert.throws(()=>variant(card,{look:{creatorLashes:{UpperLength:.5}}}),/grooms/)
  assert.throws(()=>variant(base,{look:{creatorLashes:{bEnableGrooms:false}}}),/named lash/)
  assert.equal(variant(card,{head:{lashes:'default'}}).look.creatorLashes.bEnableGrooms,true)
})

test('eye steps preserve individual starting values, other facial edits and appearance',async()=>{
  const {eyeSteps}=await import('../../scripts/fit/portrait-style.mjs')
  const patch={head:{values:{eyeSize:51,chinLength:60},anatomy:{left:{lidUpper:52},right:{lidUpper:24}}},look:{eyePupil:70}}
  const steps=eyeSteps(base,patch)
  assert.deepEqual(steps.eyes50.head.values,{eyeSize:25,chinLength:60})
  assert.equal(steps.eyes50.head.anatomy.left.lidUpper,28)
  assert.equal(steps.eyes50.head.anatomy.right.lidUpper,12)
  assert.equal(steps.eyes0.head.anatomy.left.lidUpper,4)
  assert.equal(steps.eyes0.look.eyePupil,70)
  assert.equal(patch.head.values.eyeSize,51)
  assert.throws(()=>eyeSteps(base,{look:{eyePupil:80}}),/require an edit/)
})
