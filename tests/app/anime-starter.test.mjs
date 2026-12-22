import test from 'node:test'
import assert from 'node:assert/strict'
import {stateFor} from '../../src/app/runtime.js'
import {bodyPreset,donorsFor} from '../../src/app/studio-presets.js'
import {applyRecommendedFill} from '../../src/app/preview-styles.js'
import {presetChoices} from '../../src/app/preset-parts.js'
import {bundle,normalizeProject,readProject} from '../../src/app/storage.js'
import {activePipeline,selectFillPipeline} from '../../src/studio/preview-pipelines.js'
import {restoreTab} from '../../src/app/reset.js'

test('Anime materializes independent editable controls, a wardrobe and a self-contained procedural groom',()=>{
  const a=stateFor('anime','epic'),b=stateFor('anime','epic')
  const base=stateFor('asian','epic')
  assert.equal(a.preset,'anime')
  assert.equal(a.look.animeFace,true)
  assert.equal(a.look.drawingFit,true)
  assert.equal(activePipeline(a.look).id,'anime')
  assert.equal(a.head.preset,'neutral')
  assert.equal(a.custom,true)
  assert.deepEqual(a.sourceRaw,base.sourceRaw)
  assert.notEqual(a.sourceRaw,base.sourceRaw)
  assert.deepEqual(a.attachments,{})
  assert.equal(a.look.hair,'studio')
  assert.equal(a.look.groom.cut,'waves')
  assert.equal(a.look.clothing,true)
  assert.deepEqual(new Set(a.wardrobe.items.map(item=>item.type)),new Set(bodyPreset('anime').outfit))
  assert.equal(a.detail.proportions.head,17.5)
  assert.equal(a.detail.localContours.lumbarFill,2.71)
  assert.equal(a.digits.palmWidth,-14)
  assert.deepEqual(a.angles.hand_l,[19.4,-1.7,4.1])
  assert.equal(a.pose,'relaxed')
  assert.equal(donorsFor('epic').includes(a.preset),false)
  assert.throws(()=>normalizeProject({...a,layers:[{sources:[{key:'anime',weight:1}]}]}),/blending/)
  for(const field of ['sourceRaw','detail','digits','angles','head'])assert.deepEqual(normalizeProject(a)[field],a[field])
  a.detail.proportions.head=0
  a.detail.localContours.lumbarFill=0
  a.digits.palmWidth=0
  a.angles.hand_l[0]=0
  a.look.groom.edits.push({})
  a.sourceRaw[0]+=1
  const fresh=stateFor('anime','epic')
  for(const field of ['sourceRaw','detail','digits','angles','look'])assert.deepEqual(b[field],fresh[field])
  assert.equal(base.detail.proportions,undefined)
})

test('opening a template applies its suggestion once, preserving both sets of adjustments and saved overrides',async()=>{
  const prev=stateFor('asian','epic')
  prev.look.shade='wire'
  prev.look.pipelineSettings={anime:{ink:54},realistic:{exposure:.25},wire:{opacity:36}}
  const s=stateFor('anime','epic',null,prev)
  assert.equal(activePipeline(s.look).id,'anime')
  assert.deepEqual(s.look.pipelineSettings,prev.look.pipelineSettings)
  assert.notEqual(s.look.pipelineSettings.anime,prev.look.pipelineSettings.anime)
  const petite=stateFor('asian','epic',null,s)
  assert.equal(activePipeline(petite.look).id,'realistic')
  assert.ok(!petite.look.animeFace)
  selectFillPipeline(s.look,'realistic')
  s.detail.proportions.head=8
  s.look.groom.length=85
  const restored=await readProject(await bundle(s))
  assert.equal(restored.preset,'anime')
  assert.equal(restored.detail.proportions.head,8)
  assert.equal(restored.look.groom.length,85)
  assert.equal(activePipeline(restored.look).id,'realistic')
  assert.equal(restored.look.animeFace,true)
  assert.deepEqual(restored.look.pipelineSettings,prev.look.pipelineSettings)
  assert.equal(restored.wardrobe.items.length,s.wardrobe.items.length)
  for(const id of [undefined,'wire','unknown']){
    const before=structuredClone(prev.look)
    applyRecommendedFill(prev.look,id)
    assert.deepEqual(prev.look,before)
  }
  const untagged=stateFor('neutral','epic',null,prev)
  assert.equal(activePipeline(untagged.look).id,'wire')
})

test('the three partial actions keep receiving gesture, outfit and project ownership',async()=>{
  const current=stateFor('asian','epic')
  current.look.shade='clay'
  current.angles={hand_l:[3,5,8]}
  current.digits.indexMcp=7
  current.head.values.eyeSize=10
  current.head.expression={blink:.35}
  current.head.teeth.jawOpen=.4
  const ctx={s:current,library:new Map(),saveId:'keep',snapshot:()=>structuredClone(current),
    task:(label,fn)=>fn(),panel(){},drawer(){},notify(){},replace(s,opts){assert.equal(opts.id,'keep');this.next=s}}
  const actions=presetChoices(ctx,'anime')
  assert.deepEqual(actions.map(row=>row[0]),['Apply head only','Apply body only','Apply head and body'])
  for(const [label,,apply] of actions){
    await apply()
    const next=ctx.next,head=label!=='Apply body only',body=label!=='Apply head only'
    assert.equal(activePipeline(next.look).id,'anime')
    assert.equal(!!next.look.animeFace,head)
    assert.equal(next.head.values.eyeSize,head?undefined:10)
    assert.equal(next.preset,body?'anime':'asian')
    assert.equal(next.digits.palmWidth,body?-14:undefined)
    assert.equal(next.digits.indexMcp,7)
    assert.equal(next.head.teeth.jawOpen,.4)
    assert.deepEqual(next.head.expression,current.head.expression)
    assert.equal(next.name,current.name)
    assert.equal(next.pose,current.pose)
    assert.deepEqual(next.angles,current.angles)
    assert.deepEqual(next.wardrobe,current.wardrobe)
    assert.equal(next.look.hair,current.look.hair)
    restoreTab(next,current,'Face')
    assert.equal(next.look.animeFace,undefined)
    assert.deepEqual(next.head,current.head)
  }
})

test('partial loads from Saved use the saved fill and leave old untagged records alone',async()=>{
  const current=stateFor('asian','epic'),saved={state:stateFor('anime','epic')}
  current.look.shade='clay'
  const ctx={s:current,snapshot:()=>structuredClone(current),task:(label,fn)=>fn(),
    panel(){},drawer(){},notify(){},replace(s){this.next=s}}
  const load=()=>presetChoices(ctx,'local',saved)[0][2]()
  await load()
  assert.equal(activePipeline(ctx.next.look).id,'anime')
  selectFillPipeline(saved.state.look,'realistic')
  await load()
  assert.equal(activePipeline(ctx.next.look).id,'realistic')
  delete saved.state.look.renderStyle
  await load()
  assert.equal(activePipeline(ctx.next.look).id,'clay')
  assert.equal(ctx.next.preset,'asian')
})
