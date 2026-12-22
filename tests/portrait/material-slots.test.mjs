import test from 'node:test'
import assert from 'node:assert/strict'
import {materialView} from '../../src/studio/figure.js'
import {slotSurface} from '../../src/studio/slot-surface.js'
import {readInstance} from '../../src/studio/material-instance.js'
import {restoreTab} from '../../src/app/reset.js'
import {catalog,levels,materialSlot,slotKeys,lashSlot,inheritSource,newSlotSet,resolveInstance,checkedMaterialSet,
  checkedInstance,readMaterialDocument,materialDocument} from '../../src/studio/material-slots.js'
import {graph,parameters,graphFields,ramps} from '../../src/portrait/eye-graph.js'
import {surfaces} from '../../src/portrait/eye-materials.js'
const look=()=>{
  const m=newSlotSet()
  for(const k of slotKeys)m.items[k]={name:k,strength:1}
  return {shade:'studio',skin:'#876543',clothing:true,textureOverrides:true,creatorMaterials:m}
}

test('Creator material switches keep authored settings independent of slot and texture visibility',()=>{
  const s=look(),m=s.creatorMaterials
  assert.equal(m.enabled,false)
  assert.equal(m.inherit,false)
  assert.equal(inheritSource(s),true)
  assert.equal(materialView(s),s)
  assert.equal(materialSlot(s,'Face'),undefined)
  m.enabled=true
  const view=materialView(s)
  assert.equal(inheritSource(s),false)
  assert.equal(view.textureOverrides,false)
  assert.equal(view.clothing,true)
  assert.notEqual(view.skin,s.skin)
  assert.equal(s.textureOverrides,true)
  assert.equal(materialSlot(s,'Face'),m.items.LOD0)
  assert.equal(materialSlot(s,'Body'),m.items.Body)
  m.inherit=true
  assert.equal(materialView(s),s)
  assert.equal(inheritSource(s),true)
  s.shade='clay'
  assert.equal(materialSlot(s,'Face'),undefined)
  assert.equal(materialSlot(s,'Body'),undefined)
})
test('SKM_Face slot ordering and presence follow the actual LOD maps',()=>{
  const s=look(),m=s.creatorMaterials
  m.enabled=true
  assert.equal(slotKeys.length,14)
  assert.deepEqual(levels,['LOD0','LOD1','LOD2','LOD3','LOD4','LOD5to7'])
  assert.equal(catalog.LOD5to7.slot,'head_LOD57_shader_shader')
  assert.equal(catalog.LacrimalFluid.slot,'eyeEdge_shader_shader')
  for(let index=0;index<8;index++){
    m.lod=levels[Math.min(index,5)]
    assert.equal(materialSlot(s,'Face').name,m.lod)
    for(const k of ['EyeLeft','EyeRight','Teeth','Body'])assert.equal(materialSlot(s,k).name,k)
    assert.equal(!!materialSlot(s,'EyeShell'),index<5)
    assert.equal(!!materialSlot(s,'LacrimalFluid'),index<4)
    assert.equal(lashSlot(s)?.name,index<2?'Eyelashes':index<4?'EyelashesHiLods':undefined)
  }
})
test('slot surface updates every channel when removed or disabled, including finish-only overrides',()=>{
  const s=look(),m=s.creatorMaterials
  m.enabled=true
  const {uniforms:u,update}=slotSurface()
  m.items.LOD0.color='#ff0000'
  Object.assign(m.items.Body,{roughness:.2,specGain:1.28,metal:.3,strength:.8})
  update(s)
  assert.deepEqual(u.tintFace.value.toArray(),[1,0,0,1])
  assert.deepEqual(u.tintBody.value.toArray(),[-1,-1,-1,.8])
  assert.deepEqual(u.finishBody.value.toArray(),[.2,.3,-1,0])
  assert.deepEqual(u.slotGains.value.toArray(),[1,1,1,1.28])
  m.inherit=true;delete m.items.LOD0;update(s)
  assert.deepEqual(u.tintFace.value.toArray(),[-1,-1,-1,0])
  assert.deepEqual(u.finishBody.value.toArray(),[.2,.3,-1,1])
  m.enabled=false;update(s)
  assert.deepEqual(u.tintBody.value.toArray(),[-1,-1,-1,0])
  assert.deepEqual(u.finishBody.value.toArray(),[-1,-1,-1,0])
  assert.deepEqual(u.slotGains.value.toArray(),[1,1,1,1])
})
test('typed instance edits preserve raw graph defaults and the source colors',()=>{
  const s=look()
  for(const key of ['EyeShell','LacrimalFluid']){
    const raw=surfaces[key],{item,used}=resolveInstance(key,raw)
    assert.equal(used.length,key==='EyeShell'?36:4)
    assert.ok(!used.includes('RefractionDepthBias'))
    assert.deepEqual(item.source,raw)
    const fields=graphFields(key,item.source)
    assert.equal(fields.length,key==='EyeShell'?34:4)
    const field=fields[0]
    item.graph[field.id]=.55
    assert.equal(parameters(key,item.source,item.graph)[field.id],.55)
    assert.deepEqual(item.source,raw)
    const copy=readMaterialDocument(JSON.parse(JSON.stringify(materialDocument(item))))
    assert.deepEqual(copy,item)
    assert.equal(materialDocument(item).format,'Humanoit material')
    assert.deepEqual(readMaterialDocument({...materialDocument(item),format:'Ultrahuman material'}),item)
    s.creatorMaterials.items[key]=copy
  }
  const r=ramps(parameters('EyeShell',surfaces.EyeShell))
  assert.equal(r.radius.length,16)
  assert.equal(r.hardness.length,16)
  assert.equal(r.radius[9],surfaces.EyeShell.parameters.TopShadow_Radius)
  assert.equal(r.radius[8],0)
  assert.equal(graph.offsets.length,16)
  assert.equal(graph.frequency,4.4868221)
  assert.deepEqual(checkedMaterialSet(s.creatorMaterials),s.creatorMaterials)
})
test('malformed packages, unsupported keys, wrong types and out of range material parameters fail closed',()=>{
  for(const bytes of [new Uint8Array(0),new Uint8Array(130),new Uint8Array(4096).fill(255),
    Uint8Array.from([193,131,42,158,247,255,255,255,...new Uint8Array(192)])])assert.throws(()=>readInstance(bytes))
  for(const field of [{strength:NaN},{roughness:-1},{metal:2},{roughGain:4.5},{color:'#1'},{color:['#ffffff']},{name:'\n'},{graph:{DepthOffset:.3}},
    {source:{...surfaces.EyeShell,parameters:{constructor:1}}},{source:surfaces.EyeShell,graph:{Opacity:1}},
    {source:surfaces.LacrimalFluid,graph:{Opacity:-.1}}]){
    assert.throws(()=>checkedInstance({name:'test',...field}))
  }
  assert.throws(()=>readMaterialDocument({format:'Ultrahuman material',version:2,instance:{name:'bad'}}))
  for(const change of [{items:{Other:{name:'a'}}},{lod:'LOD6'},{inherit:1},{enabled:'true'}]){
    assert.throws(()=>checkedMaterialSet({...newSlotSet(),...change}))
  }
})
test('Style reset restores project material links and bytes without changing unrelated attachments',()=>{
  const base={look:look(),attachments:{materialLOD0:{id:'kept'}}}
  const s=structuredClone(base)
  s.look.creatorMaterials.items.LOD0.name='test'
  s.attachments={face:{id:'other'},materialBody:{id:'remove'}}
  restoreTab(s,base,'Style','Textures')
  assert.deepEqual(s.look,base.look)
  assert.deepEqual(s.attachments,{face:{id:'other'},materialLOD0:{id:'kept'}})
  assert.notEqual(s.look.creatorMaterials,base.look.creatorMaterials)
})
