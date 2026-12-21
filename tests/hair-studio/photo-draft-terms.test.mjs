// A photo-match draft (match-image/hair-draft.js) is procedural hair from upstream's
// design tools on the user's own photo, not SAFE-Hair output: it is not labelled
// research-only. Every other uncatalogued strand-only cut stays fail-closed.
import test from 'node:test'
import assert from 'node:assert/strict'
import {zipSync,strToU8} from 'fflate'
import {researchHair,photoDraft,includeHairNotice,photoDraftNotice} from '../../src/hair-studio/export-terms.js'
import {settings,validateGroom} from '../../src/hair-studio/curves.js'
import {readStyle} from '../../src/hair-studio/bake.js'
import {bundle,readProject} from '../../src/app/storage.js'
import {project} from '../../src/app/models.js'
import {draftHair,draftDesign} from '../../src/app/match-image/hair-draft.js'
import {encodeAsset,decodeAsset} from '../../src/hair-studio/import.js'
import {recordDraft,isDrafted} from '../../src/hair-studio/draft-registry.js'
import {planBlend} from '../../src/hair-studio/blend.js'
import {designHair,finishDesign} from '../../src/hair-studio/design/fit.js'
import {authorHair} from '../../src/hair-studio/author.js'

const A='a'.repeat(64),B='b'.repeat(64)
const spec={family:'bob',front:[[0,-90,90],[-60,-95,95]],ends:[-150,-150],color:'#503428'}
const custom=extra=>({...settings('custom'),strandOnly:true,pending:false,...extra})
// A minimal in-memory IndexedDB for project-library.js tx(): put/get/getAllKeys on one store.
function memoryDb(store=new Map()){
  return {store,open(){
    const req={result:{transaction(){
      const tx={objectStore:()=>({put(v,k){store.set(k,v);return {}},get(k){return {result:store.get(k)}},getAllKeys(){return {result:[...store.keys()]}}})}
      queueMicrotask(()=>tx.oncomplete())
      return tx
    }}}
    queueMicrotask(()=>req.onsuccess())
    return req
  }}
}
// project-library.js caches the first database it opens: every test shares this one.
const sharedDb=memoryDb()
const terms=(groom,id)=>{const files={};includeHairNotice(files,groom,undefined,id);return files['TERMS.txt']&&new TextDecoder().decode(files['TERMS.txt'])}

test('a drop draft this browser recorded is not research-only; its terms say what it is',async()=>{
  await recordDraft(A)
  const g=custom({source:{kind:'photo-draft',asset:A}})
  assert.equal(photoDraft(g,A),true)
  assert.equal(researchHair(g,undefined,A),false)
  assert.equal(terms(g,A),photoDraftNotice)
  assert.match(photoDraftNotice,/drafted from your photo/)
  assert.match(photoDraftNotice,/No SAFE-Hair/)
})

test('any other uncatalogued strand-only cut stays research-only (fail-closed)',()=>{
  const plain=custom()
  assert.equal(researchHair(plain,undefined,A),true)
  assert.match(terms(plain,A),/SAFE-Hair\. Internal noncommercial research only/)
})

test('a marker that names another asset does not count: a refit or a swapped wig is fail-closed',async()=>{
  // Both are this browser's drafts: the marker must still name the attached one.
  await recordDraft(A);await recordDraft(B)
  const g=custom({source:{kind:'photo-draft',asset:A}})
  assert.equal(photoDraft(g,B),false)
  assert.equal(researchHair(g,undefined,B),true)
  assert.equal(researchHair(g,undefined,undefined),true)
  // Not on a non-strand cut either.
  assert.equal(photoDraft({...g,strandOnly:false},A),false)
})

test('an imported .hair archive cannot claim the marker: readStyle drops it, so the cut stays research-only',async()=>{
  // A real drafted wig, with its own sha256 claimed as the marker in the archive's recipe.
  const {data,groom}=authorHair(designHair(draftDesign(spec,{fringe:false})).recipe)
  finishDesign(groom,draftDesign(spec,{fringe:false}))
  const wig=new Uint8Array(encodeAsset(data))
  const id=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',wig)),n=>n.toString(16).padStart(2,'0')).join('')
  const forged={...groom,source:{kind:'photo-draft',asset:id}}
  await recordDraft(id)
  assert.equal(researchHair(forged,undefined,id),false,'control: with the id recorded, the recipe would pass if kept')
  const read=readStyle(zipSync({'style.json':strToU8(JSON.stringify({version:1,groom:forged,color:'#345678'})),'wig.bin':wig}))
  assert.equal('source' in read.groom,false)
  assert.equal(researchHair(read.groom,decodeAsset(read.asset),id),true)
})

test('the marker is validated: only {kind:"photo-draft", asset:<sha256>} on a strand-only cut',async()=>{
  const {groom:ok}=await draftHair(draftDesign(spec,{fringe:false}))
  validateGroom(ok,true)
  for(const source of [{kind:'photo-draft',asset:'x'},{kind:'other',asset:A},{kind:'photo-draft',asset:A,extra:1},'photo-draft',null])
    assert.throws(()=>validateGroom({...ok,source},true),/Invalid hairstyle data/,JSON.stringify(source))
  assert.throws(()=>validateGroom({...settings('bob'),source:{kind:'photo-draft',asset:A}},false),/Invalid hairstyle data/)
})

test('a marker naming a wig this browser never drafted stays research-only',async()=>{
  // Someone else's file: a strand wig, and a marker naming that wig's sha256. This browser never drafted it.
  const C='c'.repeat(64)
  assert.equal(isDrafted(C),false)
  const forged=custom({source:{kind:'photo-draft',asset:C}})
  assert.equal(photoDraft(forged,C),false)
  assert.equal(researchHair(forged,undefined,C),true)
  assert.match(terms(forged,C),/SAFE-Hair\. Internal noncommercial research only/)
})

test('your own draft is clean after a project save and a reload in the same browser; not after site data is cleared',async()=>{
  const db=sharedDb
  globalThis.indexedDB=db
  try{
    // A design no other test drafts, so its id is not recorded yet.
    const {groom,item,fibers,persist}=await draftHair(draftDesign({...spec,ends:[-160,-160]},{fringe:false}))
    assert.equal(isDrafted(item.id),false,'not recorded until the match commits (persist)')
    await persist()
    assert.ok(fibers.length>0)
    assert.deepEqual(groom.source,{kind:'photo-draft',asset:item.id})
    assert.equal(researchHair(groom,undefined,item.id),false)
    const state=project('asian')
    Object.assign(state.look,{hair:'studio',hairColor:'#503428',groom})
    state.attachments.groom=item
    const reopened=await readProject(await bundle(state))
    assert.deepEqual(reopened.look.groom.source,{kind:'photo-draft',asset:item.id})
    // A reload: a fresh registry reads what this browser stored.
    const reload=await import('../../src/hair-studio/draft-registry.js?reload')
    await reload.ready
    assert.equal(reload.isDrafted(item.id),true)
    assert.deepEqual([...db.store.keys()].filter(k=>k.startsWith('photo-draft:')),['photo-draft:'+item.id])
    // Site data cleared: nothing recorded, so the same project is research-labelled again.
    db.store.clear()
    const cleared=await import('../../src/hair-studio/draft-registry.js?cleared')
    await cleared.ready
    assert.equal(cleared.isDrafted(item.id),false)
  }finally{delete globalThis.indexedDB}
})

// A strand wig authored here but never recorded as a drop draft (standing in for
// someone else's SAFE-Hair wig), with its bytes and sha256.
async function foreignWig(ends){
  const design=draftDesign({...spec,ends},{fringe:false})
  const {data,groom}=authorHair(designHair(design).recipe)
  finishDesign(groom,design)
  const bytes=new Uint8Array(encodeAsset(data))
  const id=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('')
  return {data,groom,bytes,id}
}

test('an external project with a forged marker stays research-only after a real project load',async()=>{
  const db=sharedDb
  globalThis.indexedDB=db
  try{
    const wig=await foreignWig([-170,-170])
    assert.equal(isDrafted(wig.id),false)
    db.store.set(wig.id,wig.bytes)
    const state=project('asian')
    Object.assign(state.look,{hair:'studio',hairColor:'#503428',groom:{...wig.groom,source:{kind:'photo-draft',asset:wig.id}}})
    state.attachments.groom={id:wig.id,name:'Foreign.hair'}
    const loaded=await readProject(await bundle(state))
    assert.deepEqual(loaded.look.groom.source,{kind:'photo-draft',asset:wig.id})
    assert.equal(researchHair(loaded.look.groom,undefined,loaded.attachments.groom.id),true)
  }finally{delete globalThis.indexedDB}
})

test('a project that names one of this browser\'s drafts but carries other strands is refused by the load (digest check)',async()=>{
  const db=sharedDb
  globalThis.indexedDB=db
  try{
    const own=await foreignWig([-175,-175]),other=await foreignWig([-185,-185])
    await recordDraft(own.id)
    // The attachment claims the recorded draft's id, but the bytes are another wig's.
    db.store.set(own.id,other.bytes)
    const state=project('asian')
    Object.assign(state.look,{hair:'studio',hairColor:'#503428',groom:{...other.groom,source:{kind:'photo-draft',asset:own.id}}})
    state.attachments.groom={id:own.id,name:'Forged.hair'}
    await assert.rejects(readProject(await bundle(state)),/A project attachment is incomplete/)
  }finally{delete globalThis.indexedDB}
})

test('a blend of two saves of the same draft keeps the label: same asset, base groom kept',async()=>{
  const wig=await foreignWig([-190,-190])
  await recordDraft(wig.id)
  const base={...wig.groom,source:{kind:'photo-draft',asset:wig.id}}
  // The second save differs by one comb stroke on guide 0.
  const other={...structuredClone(base),edits:[...base.edits??[],{op:'Comb',t:.5,delta:[.01,0,0],hits:[[0,1]]}]}
  const {groom}=planBlend(wig.data,base,other,new Map([[0,1]]))
  assert.deepEqual(groom.source,{kind:'photo-draft',asset:wig.id})
  assert.equal(researchHair(groom,undefined,wig.id),false)
})

// A minimal DOM for the asset-terms panel: elements with children, attributes and text.
function fakeDocument(){
  const el=tag=>({tag,children:[],attrs:{},className:'',open:false,
    append(...k){for(const c of k)this.children.push(typeof c==='string'?{text:c}:c)},
    appendChild(c){this.children.push(c);return c},setAttribute(k,v){this.attrs[k]=v},
    get textContent(){return this.children.map(c=>c.text??c.textContent??'').join('')}})
  return {createElement:el,createElementNS:(_,tag)=>el(tag),createTextNode:text=>({text})}
}

test('the asset-terms panel names a recorded drop draft as procedural hair from the photo',async()=>{
  globalThis.document=fakeDocument()
  try{
    const {assetTerms}=await import('../../src/app/asset-terms.js')
    const wig=await foreignWig([-195,-195])
    await recordDraft(wig.id)
    const groom={...wig.groom,source:{kind:'photo-draft',asset:wig.id}}
    const ctx=s=>({s,stage:{figure:{studio:{asset:wig.data,assetId:wig.id}}}})
    const look={hair:'studio',groom}
    const drafted=assetTerms(ctx({engine:'epic',look,wardrobe:{items:[]}})).textContent
    assert.match(drafted,/Procedural hair drafted from your photo; no SAFE-Hair data\./)
    assert.doesNotMatch(drafted,/SAFE-HairInternal noncommercial research only/)
    // Not recorded: the research row instead.
    const plain=assetTerms(ctx({engine:'epic',look:{hair:'studio',groom:wig.groom},wardrobe:{items:[]}})).textContent
    assert.doesNotMatch(plain,/drafted from your photo/)
    assert.match(plain,/Internal noncommercial research only/)
  }finally{delete globalThis.document}
})
