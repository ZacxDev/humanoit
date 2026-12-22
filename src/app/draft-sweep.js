// Deletes the strand assets of photo-drop hair drafts (match-image/hair-draft.js)
// that nothing refers to any more. A drop stores a new ~6 MB asset; after Undo,
// or a later drop, only the undo stack names it, and that is gone when the page is.
//
// The draft-registry record ('photo-draft:<sha256>', hair-studio/draft-registry.js)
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
//   - the deadline is checked between reads (each library record, each record
//     of every other database, each Blob, each database, and before deleting):
//     past `budget` ms the run stops. Single reads are not cut short: the key,
//     mark, state and project-key reads, databases()/open and a Blob's
//     arrayBuffer.
//
// Passes. A library too large to read within one `budget` is read over several
// starts, one pass at a time. A pass ('sweep:drafts' .pass) fixes its
// candidates when it begins and keeps a cursor: the last library record read
// (projects, then the other records, each in key order). The next start goes
// on from there. A run that runs out of time keeps how far it got; ids found
// named on the way leave the pass (they stay). Nothing is deleted before the
// whole library has been read, so a project not read yet can name any
// candidate. Once the library is done, the run also reads every other database
// and web storage, whole, before deleting.
//   Why the part of the library already read stays read although pages write to
//   it between starts: every write through project-library.js tx() goes
//   through guard() below, in its own transaction. A value that names a
//   candidate of the running pass also stores 'sweep:kept:<id>', and that key
//   names the id. So a reference moved into a part already read (Save As and
//   delete the original, a restored recovery, a copied history) is a library
//   record the pass reads. The other databases and web storage have no such
//   guard: the run that deletes reads them whole.
//   A new pass begins at most once per RETRY ms (a day): `at` is when the last
//   one ended, whatever came of it. A pass ends without deleting when anything
//   cannot be read, when a run makes no progress (late at its first record, or
//   the part after the library alone does not fit), and when the run before
//   never finished (the record still says `running`: the page closed or
//   crashed mid-read). So a start waits for more than the key read only while
//   a pass runs, about `budget` ms each time, and every run but the last moves
//   the cursor on.
//   A full origin refuses the pass record. The run goes on without it (deleting
//   is what frees space) but cannot keep progress: it deletes only if it gets
//   to the end. A write naming a candidate also fails there (its marker cannot
//   be stored either).
const PREFIX='photo-draft:'
const SHA=/^[0-9a-f]{64}$/
export const ATTEMPT_KEY='sweep:drafts'
export const RETRY=24*3600e3
export const KEPT='sweep:kept:'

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
      try{visit(q.result,i)}catch(e){t.failed=e;return t.abort()}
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

// Every key type in one order (numbers, strings, then the rest as text): the
// cursor's order. It need not be IndexedDB's, only the same at every start.
const rank=k=>typeof k==='number'?0:typeof k==='string'?1:2
const order=(a,b)=>{
  const r=rank(a)-rank(b)
  if(r||rank(a)<2)return r||(a<b?-1:a>b?1:0)
  const x=String(a),y=String(b)
  return x<y?-1:x>y?1:0
}
const STORES=['projects','assets']
const isQuota=e=>e?.name==='QuotaExceededError'

// project-library.js tx() wraps every write transaction of the library in this.
// A value put or added while a pass runs that names one of its candidates also
// stores KEPT+id in the same transaction: the pass keeps that id (see the top).
// The pass is read first in the transaction, so before any callback of the
// caller's requests runs; values queued before it is known are checked then.
// Asset bytes (content-id keys), registry records and the sweep's own records
// are not read.
export function guard(t){
  const assets=t.objectStore('assets')
  let ids=null
  const queued=[]
  const check=(value,key)=>{
    if(!ids.size||typeof key==='string'&&(SHA.test(key)||key.startsWith(PREFIX)||key.startsWith('sweep:')))return
    const left=new Set(ids),blobs=[]
    strike(key,left,blobs)
    strike(value,left,blobs)
    // A Blob cannot be read here, so it may name any of them.
    for(const id of [...ids])if(blobs.length||!left.has(id)){ids.delete(id);assets.put(true,KEPT+id)}
  }
  const q=assets.get(ATTEMPT_KEY)
  q.onsuccess=()=>{
    const pass=q.result?.pass
    ids=new Set(Array.isArray(pass?.ids)?pass.ids.filter(id=>typeof id==='string'):[])
    for(const [value,key] of queued.splice(0))check(value,key)
  }
  const wrap=store=>new Proxy(store,{get(target,name){
    if(name==='put'||name==='add')return (value,key)=>{
      if(ids)check(value,key);else queued.push([value,key])
      return target[name](value,key)
    }
    const v=target[name]
    return typeof v==='function'?v.bind(target):v
  }})
  return new Proxy(t,{get(target,name){
    if(name==='objectStore')return store=>wrap(target.objectStore(store))
    const v=target[name]
    return typeof v==='function'?v.bind(target):v
  }})
}

// Returns the ids it deleted. `clock`: wall time for the retry record; `now`:
// monotonic time for the budget.
export async function sweepDrafts({open,idb=globalThis.indexedDB,budget=3000,now=()=>performance.now(),clock=()=>Date.now(),
  elsewhere=elsewhereDefault}={}){
  const db=await open()
  try{
    // 1. Candidates: drafts recorded under the lock whose bytes are still stored.
    // The pass record is read in the same transaction.
    const [keysQ,stateQ]=await run(db,['assets'],'readonly',t=>[t.objectStore('assets').getAllKeys(),t.objectStore('assets').get(ATTEMPT_KEY)])
    const keys=keysQ.result,state=stateQ.result??{}
    const stored=new Set(keys.filter(k=>typeof k==='string'&&SHA.test(k)))
    const drafts=new Set(keys.filter(k=>typeof k==='string'&&k.startsWith(PREFIX)&&SHA.test(k.slice(PREFIX.length))&&stored.has(k.slice(PREFIX.length)))
      .map(k=>k.slice(PREFIX.length)))
    const markers=keys.filter(k=>typeof k==='string'&&k.startsWith(KEPT))
    const pass=state.pass&&typeof state.pass==='object'&&Array.isArray(state.pass.ids)?state.pass:null
    // The pass is over, whatever came of it: a new one in a day. Its markers go.
    // A full origin refuses even this: the next start may then read again.
    const finish=()=>run(db,['assets'],'readwrite',t=>{
      const assets=t.objectStore('assets')
      assets.put({at:clock()},ATTEMPT_KEY)
      for(const k of markers)assets.delete(k)
    }).catch(e=>{if(!isQuota(e))throw e})
    if(!pass){
      if(!drafts.size)return []
      // At most one new pass a day, whatever came of the last one.
      const last=state.at
      if(Number.isFinite(last)&&clock()-last<RETRY&&clock()>=last)return []
    }else if(pass.running===true){
      // The run before never finished (closed or crashed mid-read): end the pass.
      await finish()
      return []
    }
    const ids=new Set(pass?pass.ids.filter(id=>drafts.has(id)):drafts)
    const listed=[...ids]
    const marks=await run(db,['assets'],'readonly',t=>listed.map(id=>t.objectStore('assets').get(PREFIX+id)))
    listed.forEach((id,i)=>{if(marks[i].result?.locked!==true)ids.delete(id)})
    if(!ids.size){await finish();return []}
    let cursor=pass?.cursor??null,libraryDone=pass?.libraryDone===true,persist=true
    const from={cursor,libraryDone}
    const save=running=>run(db,['assets'],'readwrite',t=>{
      const assets=t.objectStore('assets')
      assets.put({...Number.isFinite(state.at)?{at:state.at}:{},pass:{ids:[...ids],cursor,libraryDone,running}},ATTEMPT_KEY)
      // A new pass starts without the last one's markers.
      if(!pass)for(const k of markers)assets.delete(k)
    })
    // Recorded before reading (`running`). A full origin refuses it: go on
    // without (deleting is what frees space), but no progress can be kept.
    await save(true).catch(e=>{if(!isQuota(e))throw e;persist=false})
    const end=now()+budget,late=()=>now()>end
    // Out of time: keep how far the library read got if this run moved it on;
    // otherwise end the pass (no progress, so it would never end).
    const stop=async()=>{
      if(persist&&(libraryDone!==from.libraryDone||cursor!==from.cursor))await save(false).catch(e=>{if(!isQuota(e))throw e})
      else await finish()
    }
    try{
      // 2. The library's own records, one at a time, timed, from the cursor on.
      const records=keys.filter(k=>k!==ATTEMPT_KEY&&!(typeof k==='string'&&(SHA.test(k)||k.startsWith(PREFIX)||!pass&&persist&&k.startsWith(KEPT))))
      strike(records,ids)
      if(!libraryDone&&ids.size){
        const projectKeys=(await run(db,['projects'],'readonly',t=>t.objectStore('projects').getAllKeys())).result
        strike(projectKeys,ids)
        const items=[...projectKeys.sort(order).map(k=>[0,k]),...records.sort(order).map(k=>[1,k])]
          .filter(([s,k])=>!cursor||s>cursor[0]||s===cursor[0]&&order(k,cursor[1])>0)
        const blobs=[],read=[] // read: [record, Blobs found up to and with it]
        let fault=null,opened=0
        await run(db,STORES,'readonly',t=>each(t,items.map(([s,k])=>t=>t.objectStore(STORES[s]).get(k)),
          (value,i)=>{strike(value,ids,blobs);read.push([items[i],blobs.length])},late)).catch(e=>{fault=e})
        if(!fault)try{
          for(;opened<blobs.length&&ids.size;opened++){
            if(late())throw new OutOfTime()
            strike(new Uint8Array(await blobs[opened].arrayBuffer()),ids)
          }
        }catch(e){fault=e}
        // The cursor passes a record only once its Blobs are read.
        for(const [item,found] of read){if(found>opened)break;cursor=item}
        if(fault)throw fault
        libraryDone=true
      }
      if(!ids.size){await finish();return []}
      // 3. Everything else the origin stores, whole, in this run. Unreadable
      // means unproven: keep all.
      if(typeof idb?.databases!=='function'){await finish();return []}
      const blobs=[]
      for(const {name} of await idb.databases()){
        if(late())throw new OutOfTime()
        if(name&&name!=='forma.library')await strikeDatabase(idb,name,ids,blobs,late)
        await strikeBlobs(blobs.splice(0),ids,late)
        if(!ids.size){await finish();return []}
      }
      strike(elsewhere(),ids,blobs)
      await strikeBlobs(blobs.splice(0),ids,late)
      if(!ids.size){await finish();return []}
    }catch(e){
      if(e instanceof OutOfTime)await stop()
      else await finish().catch(()=>{})
      throw e
    }
    if(late()){await stop();return []}
    // 4. The assets only: the registry records stay (see the top).
    const orphans=[...ids]
    await run(db,['assets'],'readwrite',t=>{
      const assets=t.objectStore('assets')
      for(const id of orphans)assets.delete(id)
    })
    await finish()
    return orphans
  }finally{db.close()}
}
