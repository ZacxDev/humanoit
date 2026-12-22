import {loadEpicPresets} from '../../src/presets/epic.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {resolveAsset} from '../../services/epic-paths.mjs'
import {toothWeights} from '../../src/head/teeth.js'
import {teethControls} from '../../src/head/catalog.js'
import {loadEpic} from '../../src/epic/index.js'
import {readHead} from '../../src/head/archive.js'
import {lashColor} from '../../src/portrait/lash-color.js'
import {project} from '../../src/app/models.js'
import {normalizeProject} from '../../src/app/storage.js'
import {namedFeatures,dentalSettings,lashSettings} from '../../src/portrait/head-properties.js'
import {faceDocument,parseFace,applyFace} from '../../src/precision/document.js'
import features from '../../src/portrait/creator-character-data.json' with {type:'json'}
const read=file=>readFileSync(resolveAsset(file))
const model=read('public/head/model-v1.bin')
const b=await loadEpic({bytes:read('public/epic/form-v1.bin')})
const h=await b.enableHead({bytes:model})
const params={preset:'mira',teeth:{length:.35,overjet:-.45,variation:.714,jawOpen:.65},expression:{smile:.2}}
const max=(a,b)=>a.reduce((v,x,i)=>Math.max(v,Math.abs(x-b[i])),0)
test('Signed overjet, 5 opposing pairs and 4 one-sided modes address 15 distinct slots',()=>{
  const indices=[]
  for(const [i,c] of teethControls.slice(0,10).entries()){
    const high=toothWeights({[c.id]:1}),low=toothWeights({[c.id]:-1})
    assert.equal(c.min,i<6?-1:0)
    assert.equal(c.max,1)
    assert.equal(high.filter(Boolean).length,1)
    indices.push(high.indexOf(1))
    if(i<5)indices.push(low.indexOf(1))
    if(i===5)assert.equal(low[10],-1)
    if(i>5)assert.equal(low.filter(Boolean).length,0)
  }
  assert.deepEqual(indices.sort((a,b)=>a-b),Array.from({length:15},(_,i)=>i))
  assert.ok(max(h.neutral({teeth:{overjet:-1}}).teeth,h.neutral().teeth)>.01)
})
test('Variation follows the continuous Creator path and legacy projects keep their selected tooth set',()=>{
  let previous=h.neutral().teeth
  for(let i=1;i<=8;i++){
    const upper=h.neutral({teeth:{variation:i/8}}).teeth
    const middle=h.neutral({teeth:{variation:(i-.5)/8}}).teeth
    assert.deepEqual(upper,h.neutral({teeth:{variation:1,variant:i}}).teeth)
    assert.ok(max(previous,upper)>.01)
    assert.ok(max(middle,upper.map((v,j)=>(v+previous[j])*.5))<.000032)
    previous=upper
  }
  assert.equal(toothWeights({variation:1})[22],1)
  assert.equal(toothWeights({variant:7,variation:.75})[21],.75)
})
test('The transient inspection follows the jaw and restores the authored expression and neutral DNA',async()=>{
  const original=structuredClone(params),rest={positions:b.anchor}
  const neutral=h.neutral(params),before=h.apply(rest,params)
  const teeth=h.apply(rest,params,true)
  const closed=h.apply(rest,{...params,teeth:{...params.teeth,jawOpen:0}},true)
  assert.ok(teeth.head.inspectTeeth)
  assert.equal(teeth.head.raw.filter(Boolean).length,0)
  assert.ok(max(teeth.head.teeth,closed.head.teeth)>.009)
  assert.ok(max(teeth.head.teeth,before.head.teeth)>.009)
  assert.equal(h.apply(rest,params).head.inspectTeeth,false)
  assert.deepEqual(h.apply(rest,params).positions,before.positions)
  assert.deepEqual(h.neutral(params).teeth,neutral.teeth)
  assert.deepEqual(params,original)
  assert.deepEqual(features,{})
  assert.ok(!namedFeatures('asian'))
})
test('Explicit dental and lash settings round trip with the face and project',async()=>{
  const library=await loadEpicPresets(b)
  const state=project('asian')
  state.head.teeth={variation:.9,variant:5}
  state.head.lashes='ShortThin'
  state.look.creatorDental=dentalSettings({PlaqueAmount:.2})
  state.look.creatorLashes=lashSettings({Curl:.4})
  const restored=normalizeProject(JSON.parse(JSON.stringify(state)),library)
  assert.equal(restored.head.teeth.variant,5)
  assert.equal(restored.head.lashes,state.head.lashes)
  const face=parseFace(faceDocument(restored.head,restored.look),h)
  const other={look:{}}
  applyFace(other,face)
  assert.deepEqual(other.look.creatorDental,state.look.creatorDental)
  assert.deepEqual(other.look.creatorLashes,state.look.creatorLashes)
})
test('Hair absorption, lash atlas and appearance validation',async()=>{
  const db=await readHead({bytes:model})
  assert.equal(db.lashAtlasVertex.length,2144)
  assert.throws(()=>dentalSettings({PlaqueAmount:2}))
  assert.throws(()=>lashSettings({Melanin:NaN}))
  assert.throws(()=>lashSettings({DyeColor:[1,0,0]}))
  assert.deepEqual(lashColor(lashSettings({Melanin:0,Redness:0})),[1,1,1])
  assert.deepEqual(lashColor(lashSettings({DyeColor:[0,0,0,1],Redness:0})),[0,0,0])
  for(const x of lashColor(lashSettings({Melanin:1,Redness:0})))assert.ok(x>=0&&x<.00001)
})
