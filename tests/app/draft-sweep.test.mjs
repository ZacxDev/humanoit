// The drafted-hair sweep (src/app/draft-sweep.js): a photo-drop draft's strand
// asset that nothing stored names any more is deleted with its draft-registry
// record, and only when no other page has the library open. Every other asset,
// and every draft any stored record names, is kept.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fakeIndexedDB} from './fixtures/fake-idb.mjs'
import {sweepDrafts,strike} from '../../src/app/draft-sweep.js'

globalThis.IDBKeyRange??={bound:(lower,upper)=>({lower,upper})}

// Pairwise distinct ids, each with letters (so a case change is a different string): each scenario's draft
// is named by exactly one holder.
const id=n=>(n.toString(16).padStart(2,'0')+'ab').repeat(16)
const bytes=n=>Uint8Array.from({length:96},(_,i)=>(n*31+i)%251)
const LIB='forma.library'

// A library as the editor leaves it: drafts (bytes + registry record) and the records that name them.
function library(idb,{drafts=[],assets=[],projects={},records={}}={}){
  idb.dbs.set(LIB,{version:1,stores:new Map([['projects',new Map(Object.entries(projects))],['assets',new Map()]])})
  const a=idb.store(LIB,'assets')
  for(const n of drafts){a.set(id(n),bytes(n));a.set('photo-draft:'+id(n),{drafted:true,locked:true})}
  for(const n of assets)a.set(id(n),bytes(n))
  for(const [k,v] of Object.entries(records))a.set(k,v)
}
const open=idb=>()=>new Promise((resolve,reject)=>{const q=idb.open(LIB,1);q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error)})
const keys=idb=>[...idb.store(LIB,'assets').keys()].sort()
const groomed=n=>({look:{hair:'studio',groom:{source:{kind:'photo-draft',asset:id(n)}}},attachments:{groom:{id:id(n),name:'Photo draft'}}})

test('an unreferenced draft goes with its registry record; drafts the library names, and non-draft assets, stay',async()=>{
  const idb=fakeIndexedDB()
  library(idb,{drafts:[1,2,3,4,5],assets:[6],
    projects:{p:{id:'p',state:groomed(2)}},
    records:{
      'hair:h':{name:'Saved',groom:{},item:{id:id(3),name:'Photo draft'}},
      'recent:p:r':{recentId:'r',item:{id:id(4),name:'Photo draft'}},
      // A registry record whose asset is already gone is not a candidate and is left as it is.
      ['photo-draft:'+id(7)]:{drafted:true}}})
  idb.store(LIB,'assets').delete(id(5)) // 5: registry record only, bytes gone (as 7)
  const removed=await sweepDrafts({open:open(idb),idb,elsewhere:()=>[]})
  assert.deepEqual(removed,[id(1)])
  assert.deepEqual(keys(idb),[id(2),id(3),id(4),id(6),'hair:h','photo-draft:'+id(2),'photo-draft:'+id(3),'photo-draft:'+id(4),
    'photo-draft:'+id(5),'photo-draft:'+id(7),'recent:p:r'].sort())
})

test('a draft named only outside the library (another database, web storage, history) is kept; one named nowhere goes',async()=>{
  const idb=fakeIndexedDB()
  library(idb,{drafts:[1,2,3,4,5,6,7,8]})
  // Assistant recovery holds a whole project state; a cache keys by asset id; bytes and Blobs are read as text.
  idb.dbs.set('humanoit.recovery',{version:1,stores:new Map([['edits',new Map([['k',{state:groomed(2)}]])]])})
  idb.dbs.set('humanoit.cache',{version:3,stores:new Map([['previews',new Map([
    ['preview:'+id(3),{w:1}],
    ['b',new TextEncoder().encode('{"asset":"'+id(4)+'"}')],
    ['c',new Blob(['x'+id(5).toUpperCase()])]])]])})
  const removed=await sweepDrafts({open:open(idb),idb,elsewhere:()=>['forma.savedProjectId','"'+id(6)+'"',{workspace:{note:id(7)}},'https://h/editor']})
  assert.deepEqual(removed,[id(1),id(8)])
  assert.deepEqual(keys(idb).filter(k=>!k.startsWith('photo-draft:')),[2,3,4,5,6,7].map(id))
  assert.deepEqual(keys(idb).filter(k=>k.startsWith('photo-draft:')),[2,3,4,5,6,7].map(n=>'photo-draft:'+id(n)))
  // Reading another database neither creates nor upgrades one.
  assert.deepEqual((await idb.databases()).map(d=>[d.name,d.version]),[[LIB,1],['humanoit.recovery',1],['humanoit.cache',3]])
})

test('anything unreadable keeps every draft: no database listing, a database that fails to open, web storage that throws, no time left',async()=>{
  for(const fault of ['listing','open','web storage','time']){
    const idb=fakeIndexedDB()
    library(idb,{drafts:[1]})
    idb.dbs.set('other',{version:1,stores:new Map([['s',new Map([['k',{v:1}]])]])})
    if(fault==='listing')idb.databases=undefined
    if(fault==='open'){const open=idb.open;idb.open=(name,v)=>{if(name!=='other')return open(name,v)
      const q={};setTimeout(()=>{q.error=Error('denied');q.onerror?.()});return q}}
    const elsewhere=fault==='web storage'?()=>{throw Error('SecurityError')}:()=>[]
    // 'time': the clock passes the budget while the other database's records are read (the 4th reading:
    // the budget's start, before the library, before 'other', then at its first record).
    let calls=0
    const now=fault==='time'?()=>++calls<4?0:10:undefined
    const outcome=await sweepDrafts({open:open(idb),idb,elsewhere,...fault==='time'?{budget:1,now}:{}}).catch(e=>e)
    assert.ok(Array.isArray(outcome)?outcome.length===0:outcome instanceof Error,fault)
    assert.deepEqual(keys(idb),[id(1),'photo-draft:'+id(1)],fault)
  }
  // Control: the same library with nothing unreadable loses the draft.
  const idb=fakeIndexedDB()
  library(idb,{drafts:[1]})
  idb.dbs.set('other',{version:1,stores:new Map([['s',new Map([['k',{v:1}]])]])})
  assert.deepEqual(await sweepDrafts({open:open(idb),idb,elsewhere:()=>[]}),[id(1)])
})

test('a draft recorded by a page from before the lock (no `locked` mark) is never swept: that page\'s undo stack is unseen',async()=>{
  const idb=fakeIndexedDB()
  library(idb,{drafts:[1,2]})
  idb.store(LIB,'assets').set('photo-draft:'+id(1),{drafted:true})
  assert.deepEqual(await sweepDrafts({open:open(idb),idb,elsewhere:()=>[]}),[id(2)])
  assert.deepEqual(keys(idb),[id(1),'photo-draft:'+id(1)])
})

test('recordDraft marks its record as made under the lock',async()=>{
  const idb=fakeIndexedDB()
  library(idb)
  globalThis.indexedDB=idb
  ownLocks()
  try{
    // draft-registry.js uses the one shared library module: only this test in the file may.
    const registry=await import('../../src/hair-studio/draft-registry.js?mark')
    await registry.recordDraft(id(3))
    assert.deepEqual(idb.store(LIB,'assets').get('photo-draft:'+id(3)),{drafted:true,locked:true})
  }finally{delete globalThis.indexedDB}
})

test('strike: any substring, either case, keys and values, nested; bytes as text',()=>{
  const ids=()=>new Set([id(1),id(2)])
  for(const [value,left] of [
    ['x/'+id(1)+'/y',[id(2)]],
    [{[id(2)]:1},[id(1)]],
    [[[{a:new Map([['k',id(1).toUpperCase()]])}]],[id(2)]],
    [new TextEncoder().encode(id(2)),[id(1)]],
    [{a:id(1).slice(1)},[id(1),id(2)]], // 63 characters are not the id
    [new Uint8Array(64),[id(1),id(2)]]]){
    const s=ids();strike(value,s);assert.deepEqual([...s],left)
  }
})

// ---- The lock: project-library.js sweeps only with the library to itself ----

// A fresh copy of the library module (its own connection, its own lock claim).
let n=0
const freshLibrary=()=>import('../../src/app/project-library.js?sweep'+(++n))
// Every module copy holds its lock until the process ends, so each test gets
// its own lock names (as one browser profile's pages share theirs).
const realLocks=navigator.locks
let space=0
function ownLocks(){
  const prefix='test'+(++space)+':'
  const locks={request:(name,...rest)=>realLocks.request(prefix+name,...rest)}
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{locks}})
  return locks
}

test('the undo leak: a draft only the closed page\'s undo stack named is gone at the next start, registry record with it',async()=>{
  ownLocks()
  const idb=fakeIndexedDB()
  globalThis.indexedDB=idb
  try{
    library(idb,{drafts:[1,2],projects:{p:{id:'p',state:groomed(2)}}})
    // The next page start: its first library read waits for the sweep.
    const {tx}=await freshLibrary()
    const stored=await tx('assets','readonly',t=>t.getAllKeys())
    // The registry keeps only the draft that is still stored.
    assert.deepEqual(stored.sort(),[id(2),'photo-draft:'+id(2)])
  }finally{delete globalThis.indexedDB}
})

test('while another page has the library open, nothing is swept (its undo stack may still name the draft)',async()=>{
  const locks=ownLocks()
  const idb=fakeIndexedDB()
  globalThis.indexedDB=idb
  let release
  // The other page: holds the lock as project-library.js does.
  const {LIBRARY_LOCK}=await freshLibrary()
  await new Promise(held=>locks.request(LIBRARY_LOCK,{mode:'shared'},()=>{held();return new Promise(r=>{release=r})}))
  try{
    library(idb,{drafts:[1]})
    const {tx}=await freshLibrary()
    assert.deepEqual((await tx('assets','readonly',t=>t.getAllKeys())).sort(),[id(1),'photo-draft:'+id(1)])
  }finally{release();delete globalThis.indexedDB}
  // Control: once both pages have gone (a fresh lock space here), the next start sweeps the same library.
  ownLocks()
  globalThis.indexedDB=idb
  try{
    const {tx}=await freshLibrary()
    assert.deepEqual(await tx('assets','readonly',t=>t.getAllKeys()),[])
  }finally{delete globalThis.indexedDB}
})

test('a page that started first keeps the lock: a later page never sweeps under it',async()=>{
  ownLocks()
  const idb=fakeIndexedDB()
  globalThis.indexedDB=idb
  try{
    library(idb,{drafts:[1]})
    const first=await freshLibrary()
    await first.tx('assets','readonly',t=>t.getAllKeys())
    // A draft the first page made after its start (its undo stack names it; nothing stored does).
    await first.tx('assets','readwrite',t=>{t.put(bytes(9),id(9));return t.put({drafted:true,locked:true},'photo-draft:'+id(9))})
    const second=await freshLibrary()
    assert.deepEqual((await second.tx('assets','readonly',t=>t.getAllKeys())).sort(),[id(9),'photo-draft:'+id(9)])
  }finally{delete globalThis.indexedDB}
})
