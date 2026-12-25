import test from 'node:test'
import assert from 'node:assert/strict'
import {styles,createGather,settingsFor} from '../../src/hair-studio/gathers.js'
import {validateGroom} from '../../src/hair-studio/curves.js'
import {researchHair,includeHairNotice} from '../../src/hair-studio/export-terms.js'
import {recordGather} from '../../src/hair-studio/draft-registry.js'
import {decodeAsset} from '../../src/hair-studio/import.js'
import {createHash} from 'node:crypto'
import {fakeIndexedDB} from '../app/fixtures/fake-idb.mjs'

const assetId=bytes=>createHash('sha256').update(new Uint8Array(bytes)).digest('hex')

test('stable gathered routes, mirrored controls, identical saved base',async()=>{
  assert.deepEqual(styles.map(x=>x.id),['low','twins'])
  for(const {id} of styles)for(const sign of [-1,1]){
    const options={...settingsFor(id),part:sign*18,fringe:sign,drop:76,spacing:88,length:312}
    const a=createGather(options,'#603629')
    assert.deepEqual(a.ties,id==='low'?[[0,-76,-111]]:[[-88,-76,-69],[88,-76,-69]])
    const b=createGather(structuredClone(options),'#603629')
    assert.equal(assetId(a.bytes),assetId(b.bytes))
    assert.equal(decodeAsset(a.bytes).src.length,34560)
    assert.ok(a.groom.lockGroups.some(g=>g.name==='East fringe 1'))
    assert.equal(a.groom.renderMode,'strands')
  }
})

test('gather metadata alone cannot grant export rights',async()=>{
  const options=settingsFor('twins'),entry=createGather(options,'#442211')
  const id=assetId(entry.bytes),g=entry.groom
  g.gather={...options,asset:id}
  validateGroom(g,true)
  assert.equal(researchHair(g,null,id),true)
  await recordGather(id)
  assert.equal(researchHair(g,null,id),false)
  assert.equal(researchHair(g,null,'0'.repeat(64)),true)
  const files={}
  includeHairNotice(files,g,null,id)
  assert.match(new TextDecoder().decode(files['TERMS.txt']),/Humanoit gathered/)
  assert.throws(()=>validateGroom({...g,gather:{...g.gather,drop:900}},true))
  assert.throws(()=>createGather({...options,id:'loose'},'#442211'))
})

test('draft and gather registries persist different records and reload only their own key ranges',async t=>{
  const db=fakeIndexedDB(),ranges=[]
  globalThis.indexedDB=db
  globalThis.IDBKeyRange={bound(lower,upper){ranges.push([lower,upper]);return {lower,upper}}}
  t.after(()=>{delete globalThis.indexedDB;delete globalThis.IDBKeyRange})
  const photo='a'.repeat(64),gather='b'.repeat(64)
  const first=await import('../../src/hair-studio/draft-registry.js?initial')
  await Promise.all([first.ready,first.gatherReady])
  await first.recordDraft(photo)
  await first.recordGather(gather)
  const store=db.store('forma.library','assets')
  assert.deepEqual(store.get('photo-draft:'+photo),{drafted:true,locked:true})
  assert.deepEqual(store.get('gather-v1:'+gather),{locked:true})
  const second=await import('../../src/hair-studio/draft-registry.js?fresh')
  await Promise.all([second.ready,second.gatherReady])
  assert.deepEqual(ranges.slice(-2),[['photo-draft:','photo-draft:~'],['gather-v1:','gather-v1:~']])
  assert.equal(second.isDrafted(photo),true)
  assert.equal(second.isDrafted(gather),false)
  const trusted=asset=>second.localGather({cut:'custom',strandOnly:true,gather:{asset}},asset)
  assert.equal(trusted(gather),true)
  assert.equal(trusted(photo),false)
  await assert.rejects(second.recordDraft('bad'))
  await assert.rejects(second.recordGather('bad'))
})

test('project validation discards obsolete gather controls but preserves the editable strands',()=>{
  const options=settingsFor('twins'),{groom}=createGather(options,'#332211')
  for(const change of [{id:'plaits'},{version:2},{extra:0},{asset:'broken'},{drop:91}]){
    const g=structuredClone(groom)
    g.gather={...options,asset:'a'.repeat(64),...change}
    assert.throws(()=>validateGroom(g,true))
    validateGroom(g,true,{project:true})
    assert.deepEqual(g,groom)
    assert.throws(()=>createGather({...options,...change},'#332211'))
  }
  assert.throws(()=>validateGroom({...groom,density:0,gather:{}},true,{project:true}))
})

test('shelf settings restore all five handles only for the matching saved asset and style',()=>{
  const asset='c'.repeat(64)
  const original={version:1,id:'twins',part:15,drop:68,spacing:95,length:346,fringe:-1}
  const saved={...original,asset}
  assert.deepEqual(settingsFor('twins',saved,asset),original)
  assert.deepEqual(settingsFor('twins',saved,'d'.repeat(64)),settingsFor('twins'))
  assert.deepEqual(settingsFor('low',saved,asset),settingsFor('low'))
  assert.deepEqual(settingsFor('twins',{...saved,extra:true},asset),settingsFor('twins'))
})
