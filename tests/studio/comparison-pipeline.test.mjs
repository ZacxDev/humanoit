import test from 'node:test'
import assert from 'node:assert/strict'
import {Mesh,PlaneGeometry} from 'three'
import {comparisonLook,syncComparisonPipeline} from '../../src/studio/stage.js'
import {activePipeline,pipelineValues,resolvePipeline,selectFillPipeline,selectPreviewMode,setPipelineValues} from '../../src/studio/preview-pipelines.js'
import {animeUniforms,updateAnimeUniforms} from '../../src/studio/anime-lighting.js'
import {createWire} from '../../src/studio/wire.js'

function comparison(t){
  const other=Object.freeze({skin:'#315164',hair:'short',light:'sand',animeFace:false,
    clothing:true,shade:'wire',outer:'coat',pipelineSettings:{anime:{shadow:22}}})
  const look={skin:'#efe6ea',light:'nocturne',animeFace:true,clothing:false,shade:'studio',
    renderStyle:'anime',quality:'live',pipelineSettings:{anime:{shadow:71}}}
  const model=Object.freeze({id:'preset'}),frames=[],uniforms=animeUniforms()
  const mesh=new Mesh(new PlaneGeometry())
  const wire=createWire({indices:mesh.geometry.index.array},mesh)
  t.after(()=>{wire.dispose();mesh.geometry.dispose();mesh.material.dispose()})
  const figure={
    update(m,display){
      assert.equal(m,model)
      frames.push(display)
      if(display.animeShading)this.updateAnimeShading(display)
      if(display.clayShading)this.updateClayShading(display)
    },
    updateAnimeShading(display){updateAnimeUniforms(uniforms,display)},
    updateClayShading(display){this.clay=display.clayShading}
  }
  const reference={look:other,model,figure,wire}
  const sync=draft=>syncComparisonPipeline(reference,look,resolvePipeline(look,draft))
  return {other,look,reference,frames,uniforms,sync}
}

test('comparison inherits the live viewport even when the preset loaded with a different style',t=>{
  const {other,look,reference,frames,sync}=comparison(t)
  const expected={...other,clothing:false,shade:'studio',renderStyle:'anime',pipelineSettings:look.pipelineSettings}
  assert.deepEqual(comparisonLook(other,look),expected)
  sync()
  assert.deepEqual(reference.look,expected)
  assert.equal(frames[0].quality,look.quality)
  assert.equal(frames[0].animeShading.shadow,71)
  assert.equal(frames[0].animeFace,false)
  assert.equal(other.pipelineSettings.anime.shadow,22)
  look.skin='#369289'
  sync()
  assert.equal(frames.length,1)
  selectFillPipeline(look,'realistic')
  sync()
  assert.equal(frames.length,2)
  assert.equal(frames[1].renderStyle,'realistic')
  assert.equal(frames[1].skin,other.skin)
  const draft={id:'realistic',settings:{...pipelineValues(activePipeline(look)),exposure:1.5}}
  const pipeline=resolvePipeline(look,draft),moods=[]
  pipeline.preview({light:{setMood:m=>moods.push(m)}},pipeline.look)
  sync(draft)
  assert.deepEqual(moods,[look.light])
  assert.equal(reference.pipeline.settings.exposure,1.5)
  assert.equal(reference.look.light,'sand')
  assert.equal(frames.length,2)
  look.clothing=true
  sync()
  assert.equal(frames.at(-1).clothing,true)
  assert.equal(frames.at(-1).outer,'coat')
})

test('same-object drafts, cancel, apply and reset synchronize without rebuilding the comparison',t=>{
  const {look,reference,frames,uniforms,sync}=comparison(t)
  sync()
  const p=activePipeline(look),draft={id:p.id,settings:pipelineValues(p,look)}
  for(const value of [25,0,94]){
    draft.settings.shadow=value
    sync(draft)
    assert.equal(uniforms.animeShadow.value,value*.01)
    assert.equal(reference.look.pipelineSettings.anime.shadow,71)
  }
  sync()
  assert.equal(uniforms.animeShadow.value,.71)
  setPipelineValues(look,p,draft.settings)
  sync()
  assert.equal(reference.look.pipelineSettings.anime.shadow,94)
  assert.equal(uniforms.animeShadow.value,94*.01)
  setPipelineValues(look,p,pipelineValues(p))
  sync()
  assert.equal(reference.look.pipelineSettings,undefined)
  assert.equal(uniforms.animeShadow.value,.5)
  assert.equal(frames.length,1)
})

test('clay, wire and rig use current settings across pipeline changes and dialog dismissal',t=>{
  const {look,reference,frames,sync}=comparison(t)
  selectPreviewMode(look,'clay')
  sync()
  sync({id:'clay',settings:{roughness:18,tint:'#ff8800'}})
  assert.deepEqual(reference.figure.clay,{roughness:18,tint:'#ff8800'})
  sync()
  assert.equal(reference.figure.clay.roughness,72)
  selectPreviewMode(look,'wire')
  sync()
  const {lines}=reference.wire
  assert.equal(lines.visible,true)
  sync({id:'wire',settings:{opacity:0,color:'#ab0102',xray:true}})
  assert.equal(lines.material.color.getHexString(),'ab0102')
  assert.equal(lines.material.opacity,0)
  assert.equal(lines.material.depthTest,false)
  sync()
  assert.equal(lines.material.opacity,.6)
  assert.equal(lines.material.depthTest,true)
  selectPreviewMode(look,'rig')
  sync()
  assert.equal(lines.visible,false)
  sync({id:'rig',settings:{...pipelineValues(activePipeline(look)),fingers:false}})
  assert.equal(reference.pipeline.look.rigOverlay.fingers,false)
  sync()
  assert.equal(reference.pipeline.look.rigOverlay.fingers,true)
  assert.equal(frames.length,3)
})

test('changing the remembered fill in Wireframe keeps the overlay and restores that fill in Full',t=>{
  const {look,other,reference,sync}=comparison(t)
  look.pipelineSettings.wire={opacity:35}
  look.pipelineSettings.realistic={exposure:1.5}
  selectPreviewMode(look,'wire')
  sync()
  const {lines}=reference.wire
  for(const id of ['realistic','anime']){
    selectFillPipeline(look,id)
    sync()
    assert.equal(reference.pipeline.id,'wire')
    assert.equal(reference.look.renderStyle,id)
    assert.equal(lines.visible,true)
    assert(Math.abs(lines.material.opacity-.35)<1e-9)
    assert.equal(reference.pipeline.look.animeShading,undefined)
    selectPreviewMode(look,'studio')
    sync()
    assert.equal(lines.visible,false)
    assert.equal(reference.pipeline.id,id)
    assert.deepEqual(reference.pipeline.settings,pipelineValues(activePipeline(look),look))
    assert.equal(reference.pipeline.look.animeFace,other.animeFace)
    assert.equal(reference.pipeline.look.skin,other.skin)
    selectPreviewMode(look,'wire')
    sync()
  }
})
