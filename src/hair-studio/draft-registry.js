// The photo-drop drafts THIS browser made (match-image/hair-draft.js), by the
// content id of their strand asset. export-terms.js photoDraft() trusts a
// groom's photo-draft marker only for an asset recorded here: a project file
// from elsewhere can name any wig's sha256 in its marker, but it cannot add to
// this browser's registry. Projects from another browser, or after site data
// is cleared, therefore fail closed to the research label.
//
// Stored as small records beside the assets (key 'photo-draft:<sha256>') in the
// local project library (project-library.js), as saved hairstyles ('hair:'),
// faces ('face:') and lip presets ('lip:') are. The in-memory set answers
// synchronously; it starts empty (fail-closed) and is filled from storage as
// soon as this module loads.
import {tx,libraryLocked} from '../app/project-library.js'

const PREFIX='photo-draft:'
const drafted=new Set()
const hasStore=()=>typeof indexedDB!=='undefined'

// Reload the set from storage: what this browser recorded, nothing else.
export async function loadDrafts(){
  if(!hasStore())return drafted
  const keys=await tx('assets','readonly',t=>typeof IDBKeyRange!=='undefined'?
    t.getAllKeys(IDBKeyRange.bound(PREFIX,PREFIX+'~')):t.getAllKeys())
  drafted.clear()
  for(const key of keys??[])if(typeof key==='string'&&key.startsWith(PREFIX))drafted.add(key.slice(PREFIX.length))
  return drafted
}
export const ready=loadDrafts().catch(()=>drafted)

// `locked`: recorded by a page that holds the library lock (project-library.js
// libraryLocked; read once tx has opened the library, so after the lock was
// asked for). app/draft-sweep.js may delete only such drafts' assets. A page
// without the lock (from before it, or whose request failed) is invisible to
// it, so its drafts, recorded unlocked, are never swept. Records themselves are
// never deleted.
export async function recordDraft(id){
  if(!/^[0-9a-f]{64}$/.test(id))throw Error('Invalid drafted hair asset id.')
  if(hasStore())await tx('assets','readwrite',t=>t.put({drafted:true,locked:libraryLocked()},PREFIX+id))
  drafted.add(id)
}
export const isDrafted=id=>typeof id==='string'&&drafted.has(id)
