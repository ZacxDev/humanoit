// Deletes the strand assets of photo-drop hair drafts (match-image/hair-draft.js)
// that nothing refers to any more, with their draft-registry records
// (hair-studio/draft-registry.js, 'photo-draft:<sha256>'). A drop stores a new
// ~6 MB asset; after Undo, or a later drop, only the undo stack names it, and
// that is gone when the page is.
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
// drafts in its undo stack). Every other asset is left alone. An asset's own bytes are not read: assets are imported
// files (DNA, GLB, images, audio, strands), not documents naming other assets.
const PREFIX='photo-draft:'
const SHA=/^[0-9a-f]{64}$/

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
async function strikeBlobs(blobs,ids){
  for(const blob of blobs)if(ids.size)strike(new Uint8Array(await blob.arrayBuffer()),ids)
}

// fn queues its requests synchronously; they are read once the transaction completes.
function run(db,stores,mode,fn){
  return new Promise((resolve,reject)=>{
    const t=db.transaction(stores,mode)
    let out,failed=null
    t.oncomplete=()=>failed?reject(failed):resolve(out)
    t.onabort=t.onerror=()=>reject(failed??t.error??Error('Library transaction failed'))
    try{out=fn(t)}catch(e){failed=e;try{t.abort()}catch{}}
  })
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
    let failed=null
    await run(db,names,'readonly',t=>{
      for(const store of names){
        const cursor=t.objectStore(store).openCursor()
        cursor.onsuccess=()=>{
          const c=cursor.result
          if(!c||!ids.size)return
          if(late()){failed=Error('The sweep ran out of time.');return t.abort()}
          try{strike(c.key,ids,blobs);strike(c.value,ids,blobs)}catch(e){failed=e;return t.abort()}
          c.continue()
        }
      }
    }).catch(e=>{throw failed??e})
  }finally{db.close()}
}

// Returns the ids it deleted. Page start waits for it: past `budget` ms of
// reading other databases it stops and deletes nothing.
export async function sweepDrafts({open,idb=globalThis.indexedDB,budget=5000,now=()=>performance.now(),
  elsewhere=()=>[globalThis.localStorage,globalThis.sessionStorage].filter(Boolean).flatMap(s=>
    Array.from({length:s.length},(_,i)=>s.key(i)).flatMap(k=>[k,s.getItem(k)])).concat([globalThis.history?.state,globalThis.location?.href])}){
  const db=await open()
  try{
    // 1. Candidates: drafts recorded by a page holding the library lock
    // (draft-registry.js `locked`) whose bytes are still stored.
    const keys=(await run(db,['assets'],'readonly',t=>t.objectStore('assets').getAllKeys())).result
    const stored=new Set(keys.filter(k=>typeof k==='string'&&SHA.test(k)))
    const drafts=keys.filter(k=>typeof k==='string'&&k.startsWith(PREFIX)&&SHA.test(k.slice(PREFIX.length))&&stored.has(k.slice(PREFIX.length)))
    if(!drafts.length)return []
    const marks=await run(db,['assets'],'readonly',t=>drafts.map(k=>t.objectStore('assets').get(k)))
    const ids=new Set(drafts.filter((_,i)=>marks[i].result?.locked===true).map(k=>k.slice(PREFIX.length)))
    if(!ids.size)return []
    // 2. The library's own records.
    const records=keys.filter(k=>!(typeof k==='string'&&(SHA.test(k)||k.startsWith(PREFIX))))
    const read=await run(db,['projects','assets'],'readonly',t=>{
      const assets=t.objectStore('assets')
      return [t.objectStore('projects').getAll(),...records.map(key=>assets.get(key))]
    })
    const blobs=[]
    strike(records,ids,blobs)
    for(const q of read)strike(q.result,ids,blobs)
    await strikeBlobs(blobs.splice(0),ids)
    if(!ids.size)return []
    // 3. Everything else the origin stores. Unreadable means unproven: keep all.
    if(typeof idb?.databases!=='function')return []
    const end=now()+budget,late=()=>now()>end
    for(const {name} of await idb.databases()){
      if(late())return []
      if(name&&name!=='forma.library')await strikeDatabase(idb,name,ids,blobs,late)
      await strikeBlobs(blobs.splice(0),ids)
      if(!ids.size)return []
    }
    strike(elsewhere(),ids,blobs)
    await strikeBlobs(blobs.splice(0),ids)
    if(!ids.size)return []
    // 4. The asset and its registry record go together.
    const orphans=[...ids]
    await run(db,['assets'],'readwrite',t=>{
      const assets=t.objectStore('assets')
      for(const id of orphans){assets.delete(id);assets.delete(PREFIX+id)}
    })
    return orphans
  }finally{db.close()}
}
