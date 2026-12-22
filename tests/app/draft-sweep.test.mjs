// The drafted-hair sweep (src/app/draft-sweep.js): a photo-drop draft's strand
// asset that nothing stored names any more is deleted (its draft-registry record
// stays), only when no other page has the library open, at most one full read a
// day, and never past its time budget. Every other asset, and every draft any
// stored record names, is kept.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fakeIndexedDB} from './fixtures/fake-idb.mjs'
import {sweepDrafts,strike,ATTEMPT_KEY,RETRY} from '../../src/app/draft-sweep.js'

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
const all=idb=>[...idb.store(LIB,'assets').keys()]
// Asset bytes, registry records, and the rest (the attempt record left out).
const stored=idb=>all(idb).filter(k=>/^[0-9a-f]{64}$/.test(k)).sort()
const registry=idb=>all(idb).filter(k=>k.startsWith('photo-draft:')).sort()
const reg=ns=>ns.map(n=>'photo-draft:'+id(n)).sort()
const groomed=n=>({look:{hair:'studio',groom:{source:{kind:'photo-draft',asset:id(n)}}},attachments:{groom:{id:id(n),name:'Photo draft'}}})
const sweep=(idb,options={})=>sweepDrafts({open:open(idb),idb,elsewhere:()=>[],...options})

test('an unreferenced draft\'s asset goes; every registry record stays; drafts the library names, and non-draft assets, stay',async()=>{
  const idb=fakeIndexedDB()
  library(idb,{drafts:[1,2,3,4,5],assets:[6],
    projects:{p:{id:'p',state:groomed(2)}},
    records:{
      'hair:h':{name:'Saved',groom:{},item:{id:id(3),name:'Photo draft'}},
      'recent:p:r':{recentId:'r',item:{id:id(4),name:'Photo draft'}},
      // A registry record whose asset is already gone is not a candidate and is left as it is.
      ['photo-draft:'+id(7)]:{drafted:true}}})
  idb.store(LIB,'assets').delete(id(5)) // 5: registry record only, bytes gone (as 7)
  assert.deepEqual(await sweep(idb),[id(1)])
  assert.deepEqual(stored(idb),[2,3,4,6].map(id).sort())
  // A project saved to disk carries the bytes, not the record: reopening it needs the record (draft-sweep-terms test).
  assert.deepEqual(registry(idb),reg([1,2,3,4,5,7]))
  assert.deepEqual(all(idb).filter(k=>k.startsWith('hair:')||k.startsWith('recent:')),['hair:h','recent:p:r'])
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
  const removed=await sweep(idb,{elsewhere:()=>['forma.savedProjectId','"'+id(6)+'"',{workspace:{note:id(7)}},'https://h/editor']})
  assert.deepEqual(removed,[id(1),id(8)])
  assert.deepEqual(stored(idb),[2,3,4,5,6,7].map(id).sort())
  assert.deepEqual(registry(idb),reg([1,2,3,4,5,6,7,8]))
  // Reading another database neither creates nor upgrades one.
  assert.deepEqual((await idb.databases()).map(d=>[d.name,d.version]),[[LIB,1],['humanoit.recovery',1],['humanoit.cache',3]])
})

test('anything unreadable keeps every draft: no database listing, a database that fails to open, web storage that throws, no time left',async()=>{
  // Time: `now` is read for the deadline, then before each library record (here only 'hair:h'), then before each
  // database (the library itself, then 'other'), then per record of it. 'library time' runs out at the 'hair:h'
  // read (2nd: no progress, so the pass ends), 'database time' at the first record of 'other' (5th). Both stop
  // mid-read (OutOfTime), not at the last check before deleting.
  const clocks={'library time':2,'database time':5}
  for(const fault of ['listing','open','web storage','library time','database time']){
    const idb=fakeIndexedDB()
    library(idb,{drafts:[1],records:{'hair:h':{name:'Other',item:{id:id(9)}}}})
    idb.dbs.set('other',{version:1,stores:new Map([['s',new Map([['k',{v:1}]])]])})
    if(fault==='listing')idb.databases=undefined
    if(fault==='open'){const open=idb.open;idb.open=(name,v)=>{if(name!=='other')return open(name,v)
      const q={};setTimeout(()=>{q.error=Error('denied');q.onerror?.()});return q}}
    const elsewhere=fault==='web storage'?()=>{throw Error('SecurityError')}:()=>[]
    let calls=0
    const timing=clocks[fault]?{budget:1,now:()=>++calls<clocks[fault]?0:10}:{}
    const outcome=await sweep(idb,{elsewhere,...timing}).catch(e=>e)
    assert.ok(Array.isArray(outcome)?outcome.length===0:outcome instanceof Error,fault)
    assert.deepEqual(stored(idb),[id(1)],fault)
    if(clocks[fault]){
      assert.equal(calls,clocks[fault],fault+': stopped at that read')
      assert.equal(outcome?.name,'OutOfTime',fault)
    }
    // 'database time' read the whole library in this run: it keeps that (a next start reads only 'other' again).
    // Every other fault ends the pass: no progress, or unreadable.
    const left=idb.store(LIB,'assets').get(ATTEMPT_KEY)
    if(fault==='database time')assert.deepEqual(left,{pass:{ids:[id(1)],cursor:[1,'hair:h'],libraryDone:true,running:false}},fault)
    else assert.deepEqual(Object.keys(left),['at'],fault)
  }
  // Control: the same library with nothing unreadable loses the draft.
  const idb=fakeIndexedDB()
  library(idb,{drafts:[1],records:{'hair:h':{name:'Other',item:{id:id(9)}}}})
  idb.dbs.set('other',{version:1,stores:new Map([['s',new Map([['k',{v:1}]])]])})
  assert.deepEqual(await sweep(idb),[id(1)])
})

// Counts the transactions the sweep opens on the library.
function counted(idb){
  let n=0
  const opener=open(idb)
  return {count:()=>n,open:async()=>{const db=await opener();return {...db,get objectStoreNames(){return db.objectStoreNames},
    transaction:(...a)=>{n++;return db.transaction(...a)},close(){}}}}
}

test('at most one new pass a day, whatever came of the last: a later start reads the library keys and nothing else',async()=>{
  const day=RETRY,t0=1e12
  const idb=fakeIndexedDB()
  library(idb,{drafts:[1],records:{'hair:h':{name:'Other',item:{id:id(9)}}}})
  // A run late at its first record makes no progress: the pass ends, nothing deleted, `at` is when.
  const over=await sweep(idb,{clock:()=>t0,budget:1,now:(()=>{let c=0;return ()=>c++?10:0})()}).catch(e=>e)
  assert.equal(over?.name,'OutOfTime')
  assert.deepEqual(stored(idb),[id(1)])
  assert.deepEqual(idb.store(LIB,'assets').get(ATTEMPT_KEY),{at:t0})
  // Within a day: one transaction (the key read), nothing deleted, the record unchanged.
  for(const later of [1,day-1]){
    const c=counted(idb)
    assert.deepEqual(await sweepDrafts({open:c.open,idb,elsewhere:()=>[],clock:()=>t0+later}),[])
    assert.equal(c.count(),1,'only the key read, '+later+' ms later')
    assert.deepEqual(stored(idb),[id(1)])
  }
  assert.deepEqual(idb.store(LIB,'assets').get(ATTEMPT_KEY),{at:t0})
  // A day later it reads again, and the draft goes.
  assert.deepEqual(await sweep(idb,{clock:()=>t0+day}),[id(1)])
  assert.deepEqual(idb.store(LIB,'assets').get(ATTEMPT_KEY),{at:t0+day})
  // No candidate at all: the key read only, and no attempt is recorded.
  const empty=fakeIndexedDB()
  library(empty,{assets:[2]})
  const c=counted(empty)
  assert.deepEqual(await sweepDrafts({open:c.open,idb:empty,elsewhere:()=>[]}),[])
  assert.equal(c.count(),1)
  assert.equal(empty.store(LIB,'assets').has(ATTEMPT_KEY),false)
})

test('the deadline also holds at a Blob and just before deleting (both: nothing deleted)',async()=>{
  // `now` reads: the deadline, before each library record, then each Blob found ('blob at 3': the Blob in
  // 'hair:h'); with no record and no other database: before the library database, then just before deleting
  // ('delete at 3').
  for(const [fault,records,stop,outcome] of [
    ['blob',{'hair:h':{thumb:new Blob(['x'])}},3,'OutOfTime'],
    ['delete',{},3,'kept']]){
    const idb=fakeIndexedDB()
    library(idb,{drafts:[1],records})
    let calls=0
    const out=await sweep(idb,{budget:1,now:()=>++calls<stop?0:10}).catch(e=>e)
    assert.equal(calls,stop,fault)
    assert.equal(Array.isArray(out)?'kept':out?.name,outcome,fault)
    assert.deepEqual(stored(idb),[id(1)],fault)
  }
})

test('a clock that went back since the last attempt does not hold off the sweep',async()=>{
  const idb=fakeIndexedDB()
  library(idb,{drafts:[1],records:{[ATTEMPT_KEY]:{at:2e12}}})
  // Control: an attempt an hour ago holds it off.
  assert.deepEqual(await sweep(idb,{clock:()=>2e12+3600e3}),[])
  assert.deepEqual(await sweep(idb,{clock:()=>2e12-3600e3}),[id(1)])
})

test('a full origin: the attempt record cannot be written, and the draft is still swept (deleting frees space)',async()=>{
  const idb=fakeIndexedDB()
  library(idb,{drafts:[1]})
  const quota=Object.assign(Error('The quota has been exceeded.'),{name:'QuotaExceededError'})
  const data=idb.store(LIB,'assets'),set=data.set.bind(data)
  data.set=(k,v)=>{if(k===ATTEMPT_KEY)throw quota;return set(k,v)}
  assert.deepEqual(await sweep(idb),[id(1)])
  assert.deepEqual(stored(idb),[])
  assert.equal(data.has(ATTEMPT_KEY),false)
  // Any other failure of that write still stops the sweep.
  const other=fakeIndexedDB()
  library(other,{drafts:[1]})
  const d2=other.store(LIB,'assets'),set2=d2.set.bind(d2)
  d2.set=(k,v)=>{if(k===ATTEMPT_KEY)throw Object.assign(Error('broken'),{name:'UnknownError'});return set2(k,v)}
  assert.equal((await sweep(other).catch(e=>e))?.name,'UnknownError')
  assert.deepEqual(stored(other),[id(1)])
})

test('a draft recorded by a page without the lock (no `locked` mark) is never swept: that page\'s undo stack is unseen',async()=>{
  const idb=fakeIndexedDB()
  library(idb,{drafts:[1,2,3]})
  idb.store(LIB,'assets').set('photo-draft:'+id(1),{drafted:true})
  idb.store(LIB,'assets').set('photo-draft:'+id(3),{drafted:true,locked:false})
  assert.deepEqual(await sweep(idb),[id(2)])
  assert.deepEqual(stored(idb),[id(1),id(3)])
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

// ---- Passes: a library too large for one run is read over several starts ----

// A run's clock: `n` library records fit (the deadline read, then n checks on time), the next check is late.
const fits=n=>{let c=0;return {budget:1,now:()=>++c<=n+1?0:10}}
const state=idb=>idb.store(LIB,'assets').get(ATTEMPT_KEY)
const markers=idb=>all(idb).filter(k=>k.startsWith('sweep:kept:')).sort()
const plain={look:{hair:'none'}}
const run=(idb,n,t0)=>sweep(idb,{clock:()=>t0,...fits(n)}).catch(e=>e.name)

test('a library too large for one run: later starts the same day go on from where the last stopped, and the draft goes',async()=>{
  const t0=1e12
  const idb=fakeIndexedDB()
  // Six projects; only the last names draft 2. Two fit in a run.
  library(idb,{drafts:[1,2],projects:{p0:{state:plain},p1:{state:plain},p2:{state:plain},p3:{state:plain},p4:{state:plain},
    p5:{state:groomed(2)}}})
  assert.equal(await run(idb,2,t0),'OutOfTime')
  assert.deepEqual(state(idb),{pass:{ids:[id(1),id(2)],cursor:[0,'p1'],libraryDone:false,running:false}})
  assert.equal(await run(idb,2,t0),'OutOfTime')
  assert.deepEqual(state(idb),{pass:{ids:[id(1),id(2)],cursor:[0,'p3'],libraryDone:false,running:false}})
  // p5 names draft 2: it leaves the pass. The library is done; the late check is the first database's.
  assert.equal(await run(idb,2,t0),'OutOfTime')
  assert.deepEqual(state(idb),{pass:{ids:[id(1)],cursor:[0,'p5'],libraryDone:true,running:false}})
  // Nothing deleted before the whole library was read.
  assert.deepEqual(stored(idb),[id(1),id(2)])
  // The fourth start reads only what is outside the library, and deletes.
  assert.deepEqual(await run(idb,2,t0),[id(1)])
  assert.deepEqual(stored(idb),[id(2)])
  assert.deepEqual(registry(idb),reg([1,2]))
  // The pass is over: the next one in a day.
  assert.deepEqual(state(idb),{at:t0})
  assert.deepEqual(await run(idb,2,t0+1),[])
  assert.deepEqual(state(idb),{at:t0})
})

test('a draft named only by a project the pass has not read yet is kept, however many runs it takes',async()=>{
  const idb=fakeIndexedDB()
  library(idb,{drafts:[1,2],projects:{a:{state:plain},b:{state:plain},c:{state:groomed(1)}}})
  // One record a run: a, b, c; then the rest (two checks: the library database, then before deleting).
  const outcomes=[]
  for(const n of [1,1,1,2])outcomes.push(await run(idb,n,1e12))
  assert.deepEqual(outcomes,['OutOfTime','OutOfTime','OutOfTime',[id(2)]])
  assert.deepEqual(stored(idb),[id(1)])
})

test('a reference moved between starts into a part the pass has read is kept (library writes mark it)',async()=>{
  // Each page writes through project-library.js tx(), as storage.js does.
  for(const how of ['save as, then delete','history copied in a callback, then the old one deleted']){
    ownLocks()
    const idb=fakeIndexedDB()
    globalThis.indexedDB=idb
    try{
      const item={recentId:'r',item:{id:id(2),name:'Photo draft'}}
      library(idb,{drafts:[1,2,3],projects:{a:{state:plain},b:{state:plain},z:{state:groomed(1)}},
        records:{'recent:c:x':{recentId:'x'},'recent:d:x':{recentId:'x'},'recent:z:r':item}})
      // First start: a and b fit (Save As case), or every project and recent:c (history case).
      const first=how.startsWith('save')?2:4
      assert.equal(await run(idb,first,1e12),'OutOfTime',how)
      assert.deepEqual(state(idb).pass.cursor,how.startsWith('save')?[0,'b']:[1,'recent:c:x'],how)
      // A page, between starts: the reference moves behind the cursor, and the original goes.
      const {tx}=await freshLibrary()
      if(how.startsWith('save')){
        await tx('projects','readwrite',t=>t.put({id:'a',state:groomed(1)},'a'))
        await tx('projects','readwrite',t=>t.delete('z'))
      }else{
        await tx('assets','readwrite',t=>{
          const rows=t.getAll(IDBKeyRange.bound('recent:z:','recent:z:~'))
          rows.onsuccess=()=>{for(const row of rows.result)t.add(row,'recent:a:'+row.recentId)}
          return rows
        })
        await tx('assets','readwrite',t=>t.delete('recent:z:r'))
      }
      const moved=how.startsWith('save')?1:2
      assert.deepEqual(markers(idb),['sweep:kept:'+id(moved)],how)
      // The pass goes on to its end: only draft 3 was named nowhere.
      assert.deepEqual(await run(idb,20,1e12),[id(3)],how)
      assert.deepEqual(stored(idb),[id(1),id(2)].sort(),how)
      // The pass is over: its markers go.
      assert.deepEqual(markers(idb),[],how)
    }finally{delete globalThis.indexedDB}
  }
})

test('a write while no pass runs, or naming no candidate, stores no marker',async()=>{
  ownLocks()
  const idb=fakeIndexedDB()
  globalThis.indexedDB=idb
  try{
    library(idb,{drafts:[1,2],projects:{a:{state:plain},b:{state:plain}}})
    const {tx}=await freshLibrary()
    await tx('projects','readwrite',t=>t.put({id:'c',state:groomed(1)},'c'))
    assert.deepEqual(markers(idb),[])
    assert.equal(await run(idb,1,1e12),'OutOfTime')
    await tx('projects','readwrite',t=>t.put({id:'d',state:groomed(9)},'d'))
    assert.deepEqual(markers(idb),[])
    // Control: the same write naming a candidate does.
    await tx('projects','readwrite',t=>t.put({id:'d',state:groomed(2)},'d'))
    assert.deepEqual(markers(idb),['sweep:kept:'+id(2)])
  }finally{delete globalThis.indexedDB}
})

test('the cursor passes a record only once its Blobs are read',async()=>{
  const idb=fakeIndexedDB()
  library(idb,{drafts:[1,3],records:{'hair:a':{name:'A'},'hair:b':{thumb:new Blob(['x'+id(1)])},'hair:c':{name:'C'}}})
  // Three records fit; the Blob in hair:b is the late check.
  assert.equal(await run(idb,3,1e12),'OutOfTime')
  assert.deepEqual(state(idb),{pass:{ids:[id(1),id(3)],cursor:[1,'hair:a'],libraryDone:false,running:false}})
  assert.deepEqual(await run(idb,20,1e12),[id(3)])
  assert.deepEqual(stored(idb),[id(1)])
})

test('a run that never finished (the page closed mid-read) ends the pass at the next start, deleting nothing',async()=>{
  const t0=1e12
  const idb=fakeIndexedDB()
  library(idb,{drafts:[1],records:{
    [ATTEMPT_KEY]:{pass:{ids:[id(1)],cursor:null,libraryDone:true,running:true}},['sweep:kept:'+id(9)]:true}})
  assert.deepEqual(await sweep(idb,{clock:()=>t0}),[])
  assert.deepEqual(stored(idb),[id(1)])
  assert.deepEqual(state(idb),{at:t0})
  assert.deepEqual(markers(idb),[])
  // Control: the same pass, not running, goes on and deletes.
  const ok=fakeIndexedDB()
  library(ok,{drafts:[1],records:{[ATTEMPT_KEY]:{pass:{ids:[id(1)],cursor:null,libraryDone:true,running:false}}}})
  assert.deepEqual(await sweep(ok,{clock:()=>t0}),[id(1)])
})

// ---- The lock: project-library.js sweeps only when asked, with the library to itself ----

// A fresh copy of the library module (its own connection, its own lock claim).
let n=0
const freshLibrary=()=>import('../../src/app/project-library.js?sweep'+(++n))
// Every module copy holds its lock until the process ends, so each test gets
// its own lock names (as one browser profile's pages share theirs).
const realLocks=navigator.locks
let space=0
function ownLocks(request){
  const prefix='test'+(++space)+':'
  const locks={request:request??((name,...rest)=>realLocks.request(prefix+name,...rest))}
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{locks}})
  return locks
}
// A page start as start.js makes it: ask for the sweep, then read.
async function start(){
  const library=await freshLibrary()
  library.sweepAtStart()
  return library
}

test('the undo leak: a draft only the closed page\'s undo stack named is gone at the next start; its record stays',async()=>{
  ownLocks()
  const idb=fakeIndexedDB()
  globalThis.indexedDB=idb
  try{
    library(idb,{drafts:[1,2],projects:{p:{id:'p',state:groomed(2)}}})
    // The next page start: its first library read waits for the sweep.
    const {tx,libraryLocked}=await start()
    await tx('assets','readonly',t=>t.getAllKeys())
    assert.deepEqual(stored(idb),[id(2)])
    assert.deepEqual(registry(idb),reg([1,2]))
    assert.equal(libraryLocked(),true)
  }finally{delete globalThis.indexedDB}
})

test('a library module that was not asked to sweep (tests, tools, imports) never sweeps',async()=>{
  ownLocks()
  const idb=fakeIndexedDB()
  globalThis.indexedDB=idb
  try{
    library(idb,{drafts:[1]})
    const {tx}=await freshLibrary()
    await tx('assets','readonly',t=>t.getAllKeys())
    assert.deepEqual(stored(idb),[id(1)])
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
    const {tx}=await start()
    await tx('assets','readonly',t=>t.getAllKeys())
    assert.deepEqual(stored(idb),[id(1)])
  }finally{release();delete globalThis.indexedDB}
  // Control: once both pages have gone (a fresh lock space here), the next start sweeps the same library.
  ownLocks()
  globalThis.indexedDB=idb
  try{
    const {tx}=await start()
    await tx('assets','readonly',t=>t.getAllKeys())
    assert.deepEqual(stored(idb),[])
  }finally{delete globalThis.indexedDB}
})

test('a page that started first keeps the lock: a later page never sweeps under it',async()=>{
  ownLocks()
  const idb=fakeIndexedDB()
  globalThis.indexedDB=idb
  try{
    library(idb,{drafts:[1]})
    const first=await start()
    await first.tx('assets','readonly',t=>t.getAllKeys())
    // A draft the first page made after its start (its undo stack names it; nothing stored does).
    await first.tx('assets','readwrite',t=>{t.put(bytes(9),id(9));return t.put({drafted:true,locked:true},'photo-draft:'+id(9))})
    // As if a day had passed since the first page's sweep (no back-off in the way).
    idb.store(LIB,'assets').delete(ATTEMPT_KEY)
    const second=await start()
    await second.tx('assets','readonly',t=>t.getAllKeys())
    assert.deepEqual(stored(idb),[id(9)])
  }finally{delete globalThis.indexedDB}
})

test('a page whose lock request fails opens the library unlocked and records its drafts unlocked',async()=>{
  ownLocks(()=>Promise.reject(Object.assign(Error('denied'),{name:'InvalidStateError'})))
  const idb=fakeIndexedDB()
  library(idb)
  globalThis.indexedDB=idb
  try{
    const fresh=await start()
    await fresh.tx('assets','readonly',t=>t.getAllKeys())
    assert.equal(fresh.libraryLocked(),false)
    // draft-registry.js uses the one shared library module: only this test in the file may (its lock fails too).
    const registry=await import('../../src/hair-studio/draft-registry.js?unlocked')
    await registry.recordDraft(id(3))
    assert.deepEqual(idb.store(LIB,'assets').get('photo-draft:'+id(3)),{drafted:true,locked:false})
  }finally{delete globalThis.indexedDB}
})
