// The launcher reads browser saves before loading the character engine.
let dbPromise
function open(){
  return new Promise((resolve,reject)=>{
    const q=indexedDB.open('forma.library',1)
    q.onupgradeneeded=()=>{for(const key of ['projects','assets'])q.result.createObjectStore(key)}
    q.onsuccess=()=>resolve(q.result)
    q.onerror=()=>reject(q.error)
  })
}
// Every page that opens the library holds this lock, shared, for as long as it
// lives: its undo stack, parked projects and current look can name assets no
// stored record does. The drafted-hair sweep (draft-sweep.js) runs only while it
// holds the lock exclusively, so only when no other page has the library open,
// and before this page has read anything from it. It must run then: once this
// page has read the library, only an inventory of the page's own memory could
// say what it still names.
export const LIBRARY_LOCK='forma.library.open'
// The app's entry (start.js) asks for the sweep before anything reads the
// library. Nothing else does, so tests and tools never sweep on import.
let sweepRequested=false
export function sweepAtStart(){sweepRequested=true}
// True once this page holds the shared lock: draft-registry.js marks a draft
// as recorded under the lock only then.
let held=false
export const libraryLocked=()=>held
async function claim(locks=globalThis.navigator?.locks){
  // Without Web Locks (an insecure context, an old browser) no page of the
  // origin can tell whether another one is open: nothing is swept.
  if(!locks?.request)return
  if(sweepRequested)try{
    await locks.request(LIBRARY_LOCK,{mode:'exclusive',ifAvailable:true},async lock=>{
      if(!lock)return
      const {sweepDrafts}=await import('./draft-sweep.js')
      await sweepDrafts({open}).catch(()=>{})
    })
  }catch{}
  // Held until the page goes away. Granted once no sweep (here or in another
  // page) holds the lock exclusively. If the request fails the page still
  // opens, unlocked (`held` stays false).
  await new Promise(resolve=>{
    locks.request(LIBRARY_LOCK,{mode:'shared'},()=>{held=true;resolve();return new Promise(()=>{})}).catch(()=>resolve())
  })
}
function database(){
  dbPromise??=claim().then(open)
  return dbPromise
}
export async function tx(table,mode,fn,extra=[]){
  const db=await database()
  return new Promise((resolve,reject)=>{
    const t=db.transaction([table,...extra],mode),q=fn(t.objectStore(table),t)
    t.oncomplete=()=>resolve(q.result)
    t.onabort=t.onerror=()=>reject(t.error||Error('Cannot access the project library'))
  })
}
export async function listProjects(){return (await tx('projects','readonly',t=>t.getAll())).sort((a,b)=>b.updated-a.updated)}
