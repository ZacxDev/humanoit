import test from 'node:test'
import assert from 'node:assert/strict'
import {project} from '../../src/app/models.js'
import {restoreTab} from '../../src/app/reset.js'
import {faceCards,presets} from '../../src/head/catalog.js'
import {captureFace,presetCards,sameFace,selectedFace,setFaceIdentity,useFace} from '../../src/app/face-recipe.js'
import {bundle,checkedFace,checkedRecipe,readProject} from '../../src/app/storage.js'
import {activePipeline,selectFillPipeline} from '../../src/studio/preview-pipelines.js'

function starter(id){
  const s=project('asian')
  setFaceIdentity(s,id)
  return captureFace(s)
}
const save=(s,name)=>checkedFace({...captureFace(s),name,id:crypto.randomUUID(),thumb:'data:image/jpeg;base64,QQ=='})

test('Anime and Neutral share Creator geometry but select different face cards',()=>{
  const s=project('asian'),neutral=starter('neutral'),anime=starter('anime')
  assert.equal(faceCards.anime.label,'Anime')
  assert.equal(presets.anime,undefined)
  assert.deepEqual(anime.head,neutral.head)
  assert.equal(anime.recommendedFill,'anime')
  assert.equal(anime.look.animeFace,true)
  assert.equal(neutral.recommendedFill,'realistic')
  const cards=presetCards([neutral,anime],[],[])
  s.look.animeFace=false
  assert.equal(selectedFace(s,cards),0)
  assert.ok(!Object.hasOwn(captureFace(s).look,'animeFace'))
  useFace(s,anime)
  assert.equal(selectedFace(s,cards),1)
  selectFillPipeline(s.look,'realistic')
  assert.equal(activePipeline(s.look).id,'realistic')
  assert.equal(selectedFace(s,cards),1)
  assert.ok(sameFace(s,anime))
  useFace(s,anime)
  assert.equal(activePipeline(s.look).id,'anime')
  useFace(s,neutral)
  assert.equal(activePipeline(s.look).id,'realistic')
  assert.ok(!Object.hasOwn(s.look,'animeFace'))
  assert.equal(selectedFace(s,cards),0)
})

test('loading a face restores Full and only its own settings',()=>{
  const s=project('asian')
  s.head.expression={blink:.4}
  s.head.rawExpression={jaw:.2}
  s.head.teeth.jawOpen=.7
  s.look.shade='clay'
  s.look.pipelineSettings={realistic:{exposure:.3},clay:{roughness:33}}
  s.look.groom={cut:'test'}
  s.look.keyPower=27
  s.angles={head:[1,2,3]}
  s.wardrobe={items:[{id:'test'}]}
  s.attachments.faceReferenceFront={id:'test'}
  const before=structuredClone(s)
  useFace(s,starter('anime'))
  assert.deepEqual(s,{...before,look:{...before.look,shade:'studio',renderStyle:'anime',animeFace:true}})
  s.head.scale=1.1
  setFaceIdentity(s,'neutral')
  assert.equal(s.look.animeFace,undefined)
  assert.equal(activePipeline(s.look).id,'realistic')
  setFaceIdentity(s,'anime')
  assert.equal(s.look.animeFace,true)
  assert.equal(activePipeline(s.look).id,'anime')
  assert.deepEqual(s.head,{...before.head,scale:1.1})
  setFaceIdentity(s,'lena')
  assert.equal(s.head.preset,'lena')
  assert.equal(s.look.animeFace,undefined)
  assert.equal(activePipeline(s.look).id,'anime')
})

test('saved faces round-trip the rig and chosen fill independently of the active preview mode',async()=>{
  const s=project('asian')
  useFace(s,starter('anime'))
  s.head.values.eyeSize=12
  s.look.shade='wire'
  const anime=save(s,'Illustrated')
  selectFillPipeline(s.look,'realistic')
  const real=save(s,'Creator')
  assert.equal(anime.recommendedFill,'anime')
  assert.equal(real.recommendedFill,'realistic')
  assert.equal(real.look.animeFace,true)
  assert.ok(!Object.hasOwn(real.look,'renderStyle'))
  assert.ok(sameFace(s,anime))
  const cards=presetCards([],[anime],[real])
  assert.equal(cards.length,2)
  s.faceLibrary=[anime,real]
  const copy=await readProject(await bundle(s))
  assert.deepEqual(copy.faceLibrary,s.faceLibrary)
  assert.equal(activePipeline(copy.look).id,'wire')
  for(const row of copy.faceLibrary){
    useFace(copy,row)
    assert.equal(cards[selectedFace(copy,cards)].row.id,row.id)
    assert.equal(activePipeline(copy.look).id,row.recommendedFill)
    assert.equal(copy.look.animeFace,true)
    assert.equal(copy.head.values.eyeSize,12)
  }
  assert.throws(()=>checkedFace({...real,recommendedFill:'wire'}),/render pipeline/)
})

test('legacy faces clear a prior illustrated rig without imposing a new renderer',()=>{
  const s=project('asian'),legacy=starter('neutral')
  delete legacy.recommendedFill
  const old=checkedRecipe(legacy)
  assert.ok(!Object.hasOwn(old,'recommendedFill'))
  useFace(s,starter('anime'))
  useFace(s,old)
  assert.equal(s.look.animeFace,undefined)
  assert.equal(activePipeline(s.look).id,'anime')
  assert.ok(sameFace(s,old))
})

test('the face owns the alternate rig and replacing an imported face releases only its own attachment',()=>{
  const original=project('anime')
  setFaceIdentity(original,'anime')
  const current=project('anime')
  current.attachments={face:{id:'import'},faceReferenceFront:{id:'keep'}}
  Object.assign(current.look,{shade:'wire',renderStyle:'realistic',drawingFit:false,pipelineSettings:{wire:{opacity:25}}})
  restoreTab(current,original,'Style')
  assert.equal(current.look.shade,'wire')
  assert.equal(current.look.renderStyle,'realistic')
  assert.equal(current.look.drawingFit,false)
  assert.equal(current.look.pipelineSettings.wire.opacity,25)
  assert.ok(!current.look.animeFace)
  assert.equal(current.attachments.face.id,'import')
  setFaceIdentity(current,'anime')
  assert.equal(current.look.animeFace,true)
  assert.equal(current.attachments.face,undefined)
  assert.equal(current.attachments.faceReferenceFront.id,'keep')
  assert.equal(captureFace(current).recommendedFill,'anime')
})
