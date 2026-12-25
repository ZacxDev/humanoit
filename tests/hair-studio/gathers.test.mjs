import test from 'node:test'
import assert from 'node:assert/strict'
import {styles,createGather,settingsFor} from '../../src/hair-studio/gathers.js'
import {validateGroom} from '../../src/hair-studio/curves.js'
import {researchHair,includeHairNotice} from '../../src/hair-studio/export-terms.js'
import {recordGather} from '../../src/hair-studio/gather-registry.js'
import {decodeAsset} from '../../src/hair-studio/import.js'
import {assetId} from '../../src/app/storage.js'

test('stable gathered routes, mirrored controls, identical saved base',async()=>{
  assert.deepEqual(styles.map(x=>x.id),['low','twins','plaits'])
  for(const {id} of styles)for(const sign of [-1,1]){
    const options={...settingsFor(id),part:sign*18,fringe:sign,drop:76,spacing:88,length:312}
    const a=createGather(options,'#603629')
    assert.deepEqual(a.ties,id==='low'?[[0,-76,-111]]:[[-88,-76,-69],[88,-76,-69]])
    const b=createGather(structuredClone(options),'#603629')
    assert.equal(await assetId(a.bytes),await assetId(b.bytes))
    assert.equal(decodeAsset(a.bytes).src.length,34560)
    assert.ok(a.groom.lockGroups.some(g=>g.name==='East fringe 1'))
    assert.equal(a.groom.renderMode,'strands')
  }
})

test('gather metadata alone cannot grant export rights',async()=>{
  const options=settingsFor('twins'),entry=createGather(options,'#442211')
  const id=await assetId(entry.bytes),g=entry.groom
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
