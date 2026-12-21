import assert from 'node:assert/strict'
import {test} from 'node:test'
import {copyPreviewStyle,fillChoices,previewStyle,previewStyles,setPreviewStyle} from '../../src/app/preview-styles.js'
import {activePipeline,fillPipeline,selectFillPipeline} from '../../src/studio/preview-pipelines.js'

test('Full is the default mode and Realistic is the default fill for old projects',()=>{
  for(const look of [{},{shade:'studio'}]){
    assert.equal(previewStyle(look),'studio')
    assert.equal(fillPipeline(look).id,'realistic')
    assert.equal(activePipeline(look).id,'realistic')
    assert(!Object.hasOwn(look,'renderStyle'))
  }
  assert.deepEqual(previewStyles.map(([id,label])=>[id,label]),[
    ['studio','Full'],['clay','Clay'],['wire','Wireframe'],['rig','Rig']
  ])
  const fills=new Map(fillChoices)
  assert.equal(fills.get('realistic'),'Realistic')
  assert.equal(fills.get('anime'),'Anime')
})

test('every mode remembers the fill and every fill preserves the current mode and face rig',()=>{
  const original={shade:'studio',renderStyle:'anime',animeFace:true,skin:'#cf8546',clothing:true}
  const look=structuredClone(original)
  for(const [shade] of previewStyles){
    setPreviewStyle(look,shade)
    assert.deepEqual(look,{...original,shade})
    for(const [renderStyle] of fillChoices){
      selectFillPipeline(look,renderStyle)
      assert.equal(previewStyle(look),shade)
      assert.equal(activePipeline(look).id,shade==='studio'?renderStyle:shade)
      assert.deepEqual(look,{...original,shade,renderStyle})
    }
    selectFillPipeline(look,'anime')
  }
  setPreviewStyle(look,'studio')
  assert.deepEqual(look,original)
})

test('renderer names, diagnostic modes and obsolete picker tokens cannot cross selectors',()=>{
  const look={shade:'wire',renderStyle:'anime',animeFace:true}
  const original={...look}
  for(const [id] of fillChoices)setPreviewStyle(look,id)
  for(const [id] of previewStyles)selectFillPipeline(look,id)
  for(const id of ['anime-studio','unknown']){
    setPreviewStyle(look,id)
    selectFillPipeline(look,id)
  }
  assert.deepEqual(look,original)
})

test('fresh presets inherit the selected preview and independent settings while keeping their own character',()=>{
  const source={shade:'studio',renderStyle:'anime',animeFace:true,skin:'#cc8844',light:'sand',
    clothing:false,calibrateDrawings:false,sideArmPose:true,pipelineSettings:{anime:{ink:79,azimuth:-60},wire:{opacity:25}}}
  const preset={shade:'clay',renderStyle:'realistic',animeFace:false,skin:'#facb71',light:'daylight',clothing:true}
  for(const [id] of previewStyles){
    setPreviewStyle(source,id)
    const next={...preset}
    copyPreviewStyle(next,source)
    assert.equal(previewStyle(next),id)
    assert.deepEqual(next,{...preset,shade:id,renderStyle:'anime',pipelineSettings:source.pipelineSettings})
    next.pipelineSettings.anime.ink=0
    next.pipelineSettings.wire.opacity=0
    assert.equal(source.pipelineSettings.anime.ink,79)
    assert.equal(source.pipelineSettings.wire.opacity,25)
  }
})

test('a legacy Realistic preview clears preset-specific style overrides and retains implicit defaults',()=>{
  const next={shade:'wire',renderStyle:'anime',animeFace:true,pipelineSettings:{anime:{ink:44}}}
  copyPreviewStyle(next,{shade:'studio'})
  assert.equal(previewStyle(next),'studio')
  assert.deepEqual(next,{shade:'studio',animeFace:true})
})
