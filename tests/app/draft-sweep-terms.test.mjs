// PR #39 round 1 (🔴): a swept draft must stay this browser's draft. A project
// saved to disk or downloaded (bundle) carries the strand asset's bytes but not
// the draft-registry record; reopening it (readProject) puts the bytes back and
// nothing else. So the sweep deletes the asset only, never the record, and the
// reopened hair keeps its photo-draft terms instead of the research label.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fakeIndexedDB} from './fixtures/fake-idb.mjs'

globalThis.IDBKeyRange??={bound:(lower,upper)=>({lower,upper})}
// This file's one library: storage.js and draft-registry.js share the module, which opens the first indexedDB it sees.
const idb=fakeIndexedDB()
globalThis.indexedDB=idb

const {draftHair,draftDesign}=await import('../../src/app/match-image/hair-draft.js')
const {bundle,readProject}=await import('../../src/app/storage.js')
const {project}=await import('../../src/app/models.js')
const {sweepDrafts}=await import('../../src/app/draft-sweep.js')
const {loadDrafts}=await import('../../src/hair-studio/draft-registry.js')
const {photoDraft,researchHair}=await import('../../src/hair-studio/export-terms.js')

const open=()=>new Promise((resolve,reject)=>{const q=idb.open('forma.library',1);q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error)})

test('draft, save to disk, sweep, reopen: the hair is still this browser\'s photo draft, not research hair',async()=>{
  const {groom,item,persist}=await draftHair(draftDesign({family:'bob',front:[[0,-90,90],[-60,-95,95]],ends:[-150,-150],color:'#503428'},{fringe:false}))
  await persist()
  // Recorded under the library lock (Node 24 has navigator.locks): a sweep candidate.
  assert.deepEqual(idb.store('forma.library','assets').get('photo-draft:'+item.id),{drafted:true,locked:true})
  const state=project('asian')
  Object.assign(state.look,{hair:'studio',hairColor:'#503428',groom})
  state.attachments.groom=item
  const file=await bundle(state)
  // The project lives on disk only: nothing in the browser names the draft, so the sweep takes the asset.
  assert.deepEqual(await sweepDrafts({open,idb,elsewhere:()=>[]}),[item.id])
  assert.equal(idb.store('forma.library','assets').has(item.id),false)
  // Reopen the file (as after a reload: the registry is read back from storage).
  const reopened=await readProject(file)
  assert.equal(idb.store('forma.library','assets').has(item.id),true,'the bytes are back')
  assert.ok((await loadDrafts()).has(item.id),'the draft record survived the sweep')
  assert.equal(photoDraft(reopened.look.groom,reopened.attachments.groom.id),true)
  assert.equal(researchHair(reopened.look.groom,undefined,reopened.attachments.groom.id),false)
})
