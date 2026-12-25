// Deletes the strand assets of photo drafts and generated gathers
// that nothing refers to any more. Each can store a ~6 MB asset. After Undo,
// or a later drop, only the undo stack names it, and that is gone when the page is.
//
// The draft-registry record ('photo-draft:' or 'gather-v1:' plus asset ID)
// is KEPT: a project saved to disk or downloaded carries the asset's bytes but not
// the record, and reopening it puts the bytes back. Without the record that hair
// would be research-labelled (export-terms.js photoDraft). A record is ~60 bytes.
//
// Run by project-library.js only while it holds the library lock exclusively:
// no other page has the library open, and this page has not read it yet, so no
// undo stack, parked project or current look anywhere can name an asset. What
// is left is stored, and all of it is read:
//   - the library: every project, and every record that is not an asset's bytes
//     (saved and recent hairstyles, outfits, faces, lip presets ...);
//   - every other IndexedDB database of the origin, every record, keys and
//     values, bytes included (assistant recovery, MCP sessions, caches ...);
//   - localStorage, sessionStorage, this tab's history.state and its URL.
// An asset is kept if its id appears anywhere in that, as any part of any string.
// If any of it cannot be read, nothing is deleted.
//
// Only drafts are candidates: ids in this browser's draft registry, recorded by
// a page that held the lock (a page from before the lock may still hold its own
// drafts in its undo stack). Every other asset is left alone. An asset's own
// bytes are not read: assets are imported files (DNA, GLB, images, audio,
// strands), not documents naming other assets.
//
// Cost. The page waits for the sweep, so:
//   - finding the candidates is one key read of the library (every start);
//   - the full read runs at most once per RETRY ms (a day), whatever its outcome:
//     the attempt time is stored ('sweep:drafts') before it starts (skipped
//     when the origin is out of space, so the sweep can still free some);
//   - the deadline is checked between reads (each library record, each record
//     of every other database, each Blob, each database, and before deleting):
//     past `budget` ms the sweep stops and deletes nothing. Single reads are
//     not cut short: the key and mark reads, databases()/open, the projects
//     getAll and a Blob's arrayBuffer.
// So a start waits for more than the key read at most once a day, and then at
// most about `budget` ms.
const MARK=/^(?:photo-draft|gather-v1):([0-9a-f]{64})$/
const SHA=/^[0-9a-f]{64}$/
export const ATTEMPT_KEY='sweep:drafts'
export const RETRY=24*3600e3

// Drop from `ids` every id that `value` mentions. Strings are matched
// case-insensitively; bytes are read as Latin-1 text. A Blob cannot be read
// synchronously: it goes on `blobs` for the caller to read.
export function strike(value,ids,blobs=[],seen=new Set()){
  if(!ids.size||value==null)return
  if(typeof value==='string'){
    const text=value.toLowerCase()
    for(const id of ids)if(text.includes(id))ids.delete(id)
    return
  }
  if(typeof value!=='object')return
  if(value instanceof ArrayBuffer||ArrayBuffer.isView(value)){
    const bytes=value instanceof ArrayBuffer?new Uint8Array(value):new Uint8Array(value.buffer,value.byteOffset,value.byteLength)
    if(bytes.length>=64)strike(new TextDecoder('latin1').decode(bytes),ids)
    return
  }
  if(typeof Blob!=='undefined'&&value instanceof Blob){blobs.push(value);return}
  if(seen.has(value))return
  seen.add(value)
  if(value instanceof Map||value instanceof Set){for(const entry of value)strike(entry,ids,blobs,seen);return}
  for(const key of Object.keys(value)){strike(key,ids,blobs,seen);strike(value[key],ids,blobs,seen)}
}

class OutOfTime extends Error{constructor(){super('The sweep ran out of time.');this.name='OutOfTime'}}

// fn queues its requests synchronously (more may follow from their callbacks);
// they are read once the transaction completes. fn's callbacks may set
// t.failed and abort.
function run(db,stores,mode,fn){
  return new Promise((resolve,reject)=>{
    const t=db.transaction(stores,mode)
    let out
    t.failed=null
    t.oncomplete=()=>t.failed?reject(t.failed):resolve(out)
    t.onabort=t.onerror=()=>reject(t.failed??t.error??Error('Library transaction failed'))
    try{out=fn(t)}catch(e){t.failed=e;try{t.abort()}catch{}}
  })
}
// Read one record per callback, timed: the transaction stays alive and a
// record past the deadline ends it.
function each(t,requests,visit,late){
  const next=i=>{
    if(i>=requests.length)return
    if(late()){t.failed=new OutOfTime();return t.abort()}
    const q=requests[i](t)
    q.onsuccess=()=>{
      try{visit(q.result)}catch(e){t.failed=e;return t.abort()}
      next(i+1)
    }
  }
  next(0)
}
async function strikeBlobs(blobs,ids,late){
  for(const blob of blobs){
    if(!ids.size)return
    if(late())throw new OutOfTime()
    strike(new Uint8Array(await blob.arrayBuffer()),ids)
  }
}

// Every record of another database, keys and values. Opening an existing
// database without a version never upgrades it; one that has gone since it was
// listed is not created again.
async function strikeDatabase(idb,name,ids,blobs,late){
  const db=await new Promise((resolve,reject)=>{
    const q=idb.open(name)
    q.onupgradeneeded=()=>{q.transaction.abort()}
    q.onsuccess=()=>resolve(q.result)
    q.onerror=()=>q.error?.name==='AbortError'?resolve(null):reject(q.error)
    q.onblocked=()=>reject(Error('Database '+name+' is busy.'))
  })
  if(!db)return
  try{
    const names=[...db.objectStoreNames]
    if(!names.length)return
    await run(db,names,'readonly',t=>{
      for(const store of names){
        const cursor=t.objectStore(store).openCursor()
        cursor.onsuccess=()=>{
          const c=cursor.result
          if(!c||!ids.size||t.failed)return
          if(late()){t.failed=new OutOfTime();return t.abort()}
          try{strike(c.key,ids,blobs);strike(c.value,ids,blobs)}catch(e){t.failed=e;return t.abort()}
          c.continue()
        }
      }
    })
  }finally{db.close()}
}

const elsewhereDefault=()=>[globalThis.localStorage,globalThis.sessionStorage].filter(Boolean).flatMap(s=>
  Array.from({length:s.length},(_,i)=>s.key(i)).flatMap(k=>[k,s.getItem(k)])).concat([globalThis.history?.state,globalThis.location?.href])

// Returns the ids it deleted. `clock`: wall time for the retry record; `now`:
// monotonic time for the budget.
export async function sweepDrafts({open,idb=globalThis.indexedDB,budget=3000,now=()=>performance.now(),clock=()=>Date.now(),
  elsewhere=elsewhereDefault}={}){
  const db=await open()
  try{
    // 1. Candidates: drafts recorded under the lock whose bytes are still stored.
    // The attempt record is read in the same transaction.
    const [keysQ,lastQ]=await run(db,['assets'],'readonly',t=>[t.objectStore('assets').getAllKeys(),t.objectStore('assets').get(ATTEMPT_KEY)])
    const keys=keysQ.result
    const stored=new Set(keys.filter(k=>typeof k==='string'&&SHA.test(k)))
    const drafts=[]
    for(const key of keys){
      const id=typeof key==='string'&&MARK.exec(key)?.[1]
      if(id&&stored.has(id))drafts.push({key,id})
    }
    if(!drafts.length)return []
    // At most one full read a day, whatever came of the last one.
    const last=lastQ.result?.at
    if(Number.isFinite(last)&&clock()-last<RETRY&&clock()>=last)return []
    // A full origin refuses even this small write. Go on without the record:
    // deleting the orphans is what frees space. (No record: the next start
    // may read again.)
    await run(db,['assets'],'readwrite',t=>t.objectStore('assets').put({at:clock()},ATTEMPT_KEY))
      .catch(e=>{if(e?.name!=='QuotaExceededError')throw e})
    const end=now()+budget,late=()=>now()>end
    const marks=await run(db,['assets'],'readonly',t=>drafts.map(({key})=>t.objectStore('assets').get(key)))
    const ids=new Set(drafts.map(d=>d.id))
    // Even one unproven marker (including legacy boolean gathers) protects the bytes.
    drafts.forEach(({id},i)=>{if(marks[i].result?.locked!==true)ids.delete(id)})
    if(!ids.size)return []
    // 2. The library's own records, one at a time, timed.
    const blobs=[]
    const records=keys.filter(k=>k!==ATTEMPT_KEY&&!(typeof k==='string'&&(SHA.test(k)||MARK.test(k))))
    strike(records,ids,blobs)
    await run(db,['projects','assets'],'readonly',t=>each(t,[
      t=>t.objectStore('projects').getAll(),
      ...records.map(key=>t=>t.objectStore('assets').get(key))],
      value=>strike(value,ids,blobs),late))
    await strikeBlobs(blobs.splice(0),ids,late)
    if(!ids.size)return []
    // 3. Everything else the origin stores. Unreadable means unproven: keep all.
    if(typeof idb?.databases!=='function')return []
    for(const {name} of await idb.databases()){
      if(late())return []
      if(name&&name!=='forma.library')await strikeDatabase(idb,name,ids,blobs,late)
      await strikeBlobs(blobs.splice(0),ids,late)
      if(!ids.size)return []
    }
    strike(elsewhere(),ids,blobs)
    await strikeBlobs(blobs.splice(0),ids,late)
    if(!ids.size||late())return []
    // 4. The assets only: the registry records stay (see the top).
    const orphans=[...ids]
    await run(db,['assets'],'readwrite',t=>{
      const assets=t.objectStore('assets')
      for(const id of orphans)assets.delete(id)
    })
    return orphans
  }finally{db.close()}
}
