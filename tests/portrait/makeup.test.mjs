import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import characters from '../../src/portrait/creator-character-data.json' with {type:'json'}
import {checkedMakeup,makeupDefaults,makeupFor,namedMakeup,maskList,makeupTypes,hasMakeup,shiftFoundation} from '../../src/portrait/makeup.js'
import {makeupMaterial,masksReady,prepareMakeup} from '../../src/portrait/makeup-material.js'
import {normalizeProject} from '../../src/app/storage.js'
import {project} from '../../src/app/models.js'
test('User makeup layers survive a project round trip without stock characters',()=>{
  assert.deepEqual(characters,{})
  assert.deepEqual(checkedMakeup(),makeupDefaults)
  assert.equal(namedMakeup('asian'),null)
  const s=project('asian')
  const m=checkedMakeup({Eyes:{Type:'SoftSmokey'},Blush:{Type:'LowSweep'},Lips:{Type:'Cupid'}})
  s.look.creatorMakeup=m;s.look.makeupBase=s.look.skin
  assert.ok(hasMakeup(m))
  assert.deepEqual(maskList(m),['SoftSmokey','LowSweep','Cupid'])
  assert.deepEqual(normalizeProject(JSON.parse(JSON.stringify(s))).look.creatorMakeup,m)
})
test('HSV swatches, custom colors and skin-dependent palette follow the source index',()=>{
  const c=[.6,.4,.2,1]
  const approximate=(a,b)=>a.forEach((v,i)=>assert.ok(Math.abs(v-b[i])<1e-7))
  approximate(shiftFoundation(c,9),c)
  approximate(shiftFoundation(c,0),[.72,.444,.168,1])
  approximate(shiftFoundation(c,0,0,.17),[.804,.536,.268,1])
  const palette=Array.from({length:35},(_,i)=>JSON.stringify(shiftFoundation(c,i)))
  assert.equal(new Set(palette).size,35)
  const m=checkedMakeup({Foundation:{bApplyFoundation:true,PresetIndex:2}})
  const look={skin:'#e3b098',creatorMakeup:m,makeupBase:'#ebb69f'}
  assert.notDeepEqual(makeupFor(look).Foundation.Color,m.Foundation.Color)
  m.Foundation.PresetIndex=-1
  assert.deepEqual(makeupFor(look).Foundation.Color,m.Foundation.Color)
})
test('Malformed makeup values cannot address unlisted textures or invalid factors',()=>{
  for(const entry of [{Lips:{Type:'../file'}},{Blush:{Type:null}},{Eyes:{PrimaryColor:[1,0,0]}},{Eyes:{Opacity:13}},{Foundation:{PresetIndex:35}},{Foundation:{bApplyFoundation:1}}]){
    assert.throws(()=>checkedMakeup(entry),/Invalid makeup/)
  }
})
test('all 16 makeup masks are generated locally and preserve their pigment channels',async t=>{
  t.mock.method(globalThis,'fetch',()=>assert.fail('makeup must work offline'))
  const a=makeupMaterial(),b=makeupMaterial(),digests=new Set()
  t.after(()=>{a.dispose();b.dispose()})
  const sets={Foundation:['Foundation'],...makeupTypes}
  for(const [group,styles] of Object.entries(sets))for(const id of styles){
    if(id==='None')continue
    const m=checkedMakeup({[group]:group==='Foundation'?{bApplyFoundation:true}:{Type:id}})
    assert.ok(!masksReady(m))
    await Promise.all([prepareMakeup(m),prepareMakeup(m)])
    assert.ok(masksReady(m))
    const look={creatorMakeup:m,shade:'studio',skin:'#a07864'}
    a.update(look);b.update(look)
    const slot='paint'+group+'Mask'
    const texture=a.uniforms[slot].value
    assert.notEqual(texture,b.uniforms[slot].value)
    assert.equal(texture.image.data,b.uniforms[slot].value.image.data)
    const {data,width,height}=texture.image
    const channels=group==='Eyes'||group==='Foundation'?2:1
    assert.equal(width,height)
    assert.ok(width>=(group==='Foundation'?1024:2048))
    assert.equal(data.length,width*height*channels)
    for(let i=0;i<channels;i++){
      let min=255,max=0
      for(let k=i;k<data.length;k+=channels){min=Math.min(min,data[k]);max=Math.max(max,data[k])}
      if(id==='PandaSmudge'&&i===1)assert.equal(max,0)
      else assert.ok(max>10&&min===0,id+' mask '+i)
    }
    digests.add(createHash('sha256').update(data).digest('hex'))
    b.dispose()
    a.update(look)
    assert.equal(a.uniforms[slot].value,texture)
  }
  assert.equal(digests.size,16)
  const m=checkedMakeup({Foundation:{bApplyFoundation:true},Lips:{Type:'Cupid'},Blush:{Type:'Apple'},Eyes:{Type:'DoubleMod'}})
  const look={creatorMakeup:m,shade:'studio',skin:'#a07864'}
  a.update(look)
  assert.deepEqual(a.uniforms.paintFlags.value.toArray(),[1,1,1,1])
  const eye=a.uniforms.paintEyesMask.value
  m.Eyes.Edge=.75
  a.update(look)
  assert.equal(a.uniforms.paintEyesMask.value,eye)
  assert.equal(a.uniforms.paintShape.value.x,.75)
  a.update({...look,creatorMakeup:checkedMakeup()})
  assert.ok(!a.enabled)
  for(const group of Object.keys(sets))assert.equal(a.uniforms['paint'+group+'Mask'].value,null)
})
