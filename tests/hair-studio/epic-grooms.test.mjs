import test from 'node:test'
import assert from 'node:assert/strict'
import {zipSync,strToU8} from 'fflate'
import {knownCut,preset,settings,validateGroom} from '../../src/hair-studio/curves.js'
import {bake,readStyle} from '../../src/hair-studio/bake.js'
import {bundle,normalizeProject,readProject} from '../../src/app/storage.js'
import {project} from '../../src/app/models.js'

for(const cut of ['Hair_M_BobStraight','Hair_S_Casual']){
  test(cut+' projects keep edits, but cannot activate or export the missing strands',async()=>{
    const state=project('asian')
    const groom={...settings('bob'),cut,density:20000,libraryId:'epic:'+cut,
      edits:[{op:'Scissors',cuts:[19999,12]}]}
    Object.assign(state.look,{hair:'studio',hairColor:'#583817',groom})
    const reopened=await readProject(await bundle(state))
    assert.equal(reopened.look.hair,'none')
    assert.equal(reopened.look.hairColor,state.look.hairColor)
    assert.deepEqual(reopened.look.groom,groom)
    assert.deepEqual((await readProject(await bundle(reopened))).look.groom,groom)
    assert.equal(knownCut(cut),false)
    assert.throws(()=>preset(cut),/Unknown hair preset/)
    assert.throws(()=>validateGroom(groom,false),/no longer available/)
    const archive=zipSync({'style.json':strToU8(JSON.stringify({version:1,groom,color:'#345678'}))})
    assert.throws(()=>readStyle(archive),/no longer available/)
    await assert.rejects(bake({s:reopened,stage:{figure:{}}},'style'),/available hairstyle/)
    groom.edits[0].cuts[0]=20000
    assert.throws(()=>normalizeProject(state),/Invalid hairstyle/)
  })
}

test('only retired cuts are disabled when loading projects',()=>{
  const state=project('asian')
  Object.assign(state.look,{hair:'studio',groom:settings('bob')})
  assert.equal(normalizeProject(state).look.hair,'studio')
  state.look.groom.cut='missing'
  assert.throws(()=>normalizeProject(state),/Invalid hairstyle/)
})
