// Procedural hairstyles made in this browser, indexed by the
// content id of their strand asset. export-terms.js photoDraft() trusts a
// groom's photo-draft marker only for an asset recorded here: a project file
// from elsewhere can name any wig's sha256 in its marker, but it cannot add to
// this browser's registry. Projects from another browser, or after site data
// is cleared, therefore fail closed to the research label.
//
// Stored as small records beside the assets (keys 'photo-draft:<sha256>'
// and 'gather-v1:<sha256>') in the
// local project library (project-library.js), as saved hairstyles ('hair:'),
// faces ('face:') and lip presets ('lip:') are. The in-memory set answers
// synchronously; it starts empty (fail-closed) and is filled from storage as
// soon as this module loads.
import {tx,libraryLocked} from '../app/project-library.js'

function registry(prefix,recordValue,invalid){
  const known=new Set()
  async function load(){
    if(typeof indexedDB==='undefined')return known
    const keys=await tx('assets','readonly',t=>typeof IDBKeyRange!=='undefined'?
      t.getAllKeys(IDBKeyRange.bound(prefix,prefix+'~')):t.getAllKeys())
    known.clear()
    for(const key of keys??[])if(typeof key==='string'&&key.startsWith(prefix))known.add(key.slice(prefix.length))
    return known
  }
  async function record(id){
    if(!/^[0-9a-f]{64}$/.test(id))throw Error(invalid)
    if(typeof indexedDB!=='undefined')await tx('assets','readwrite',t=>t.put(recordValue(),prefix+id))
    known.add(id)
  }
  return {load,record,has:id=>typeof id==='string'&&known.has(id),ready:load().catch(()=>known)}
}

// Read the lock inside the transaction, after the library opens. The sweep
// may delete assets only for drafts recorded while holding the library lock.
const drafts=registry('photo-draft:',()=>({drafted:true,locked:libraryLocked()}),'Invalid drafted hair asset id.')
export const {load:loadDrafts,record:recordDraft,has:isDrafted,ready}=drafts

const gathers=registry('gather-v1:',()=>({locked:libraryLocked()}),'Invalid gathered asset ID.')
export const recordGather=gathers.record
export const gatherReady=gathers.ready.then(()=>undefined)
export const localGather=(g,id)=>g?.cut==='custom'&&g.strandOnly&&g.gather?.asset===id&&gathers.has(id)
