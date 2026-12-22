import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {zipSync,strToU8} from 'fflate'
import {libraryRoute,libraryStatusRoute} from '../../services/content-catalog.mjs'
import files from '../../services/pack-files.json' with {type:'json'}
import {hairPackages} from '../../src/content/character-library.js'
import {applyPresetHair} from '../../src/hair-studio/preset-hair.js'
import {settings,stride} from '../../src/hair-studio/curves.js'
import {encodeAsset,fitDefaults} from '../../src/hair-studio/import.js'
import {library} from '../platform/digit-store.mjs'

const item=hairPackages.find(entry=>entry.id==='shadow-blonde')
const fresh=()=>({look:{hair:'studio',groom:settings('waves'),hairColor:'#532910',skin:'#ffeedd'},
  attachments:{other:{id:'preserved'}}})
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const wig=new Uint8Array(encodeAsset({
  positions:Float32Array.of(0,0,0,.02,.01,0,0,.03,.04),indices:Uint32Array.of(0,1,2),
  src:new Float32Array(stride).fill(.1),fibers:new Float32Array(stride).fill(.1),links:Uint16Array.of(0)
}))
const groom={...settings('custom'),fit:fitDefaults,pending:false,density:1}
const archive=asset=>zipSync({'style.json':strToU8(JSON.stringify({version:1,groom,color:'#846b51'})),'wig.bin':asset})

// Pin a synthetic, single-guide package for the real importer. No real
// content bytes, project folders or external services participate.
function serve(t,bytes){
  const key=item.keys[1],original=files[key]
  t.after(()=>{files[key]=original})
  files[key]={bytes:bytes.length,sha256:sha(bytes)}
  const calls=[]
  t.mock.method(globalThis,'fetch',async(url,{headers})=>{
    calls.push([url,headers['X-Humanoit']])
    return url===libraryStatusRoute?Response.json({installed:true,bytes:item.bytes}):new Response(bytes)
  })
  return calls
}

test('absent and non-hairstyle IDs never probe Packages or workspace files',async t=>{
  const fetch=t.mock.method(globalThis,'fetch',async()=>Response.json({installed:false}))
  const state=fresh(),before=structuredClone(state)
  for(const id of [undefined,'','sora-05','folder:local:Waves.hair'])
    assert.equal(await applyPresetHair(state,id),false)
  assert.equal(fetch.mock.callCount(),0)
  assert.deepEqual(state,before)
})

test('missing and unreachable inventories retain the complete procedural fallback',async t=>{
  const calls=[],state=fresh(),before=structuredClone(state)
  t.mock.method(globalThis,'fetch',async url=>{
    calls.push(url)
    if(calls.length===1)return Response.json({installed:false})
    throw TypeError('Offline')
  })
  assert.equal(await applyPresetHair(state,item.id),false)
  assert.equal(await applyPresetHair(state,item.id),false)
  assert.deepEqual(calls,[libraryStatusRoute,libraryStatusRoute])
  assert.deepEqual(state,before)
})

test('losing Companion access after the inventory check keeps the fallback',async t=>{
  const state=fresh(),before=structuredClone(state)
  t.mock.method(globalThis,'fetch',async url=>{
    if(url===libraryStatusRoute)return Response.json({installed:true,bytes:item.bytes})
    throw new DOMException('Companion connection cancelled.','AbortError')
  })
  assert.equal(await applyPresetHair(state,item.id),false)
  assert.deepEqual(state,before)
})

test('installed hair reads only the verified archive and stores an independent editable copy',async t=>{
  const data=library(t),calls=serve(t,archive(wig)),state=fresh()
  assert.equal(await applyPresetHair(state,item.id),true)
  assert.deepEqual(calls,[[libraryStatusRoute,item.revision],[libraryRoute,item.revision+':1']])
  assert.deepEqual(state.look,{hair:'studio',showHair:true,head:'none',shade:'studio',hairColor:'#846b51',skin:'#ffeedd',
    groom:{...groom,title:item.title,libraryId:'library:'+item.id,recentId:''}})
  const id=sha(wig)
  assert.deepEqual(state.attachments,{other:{id:'preserved'},groom:{id,name:item.title+'.hair'}})
  assert.deepEqual(data.get(id),wig)
  state.look.groom.fit.yaw=15
  const second=fresh()
  assert.equal(await applyPresetHair(second,item.id),true)
  assert.deepEqual(second.look.groom.fit,fitDefaults)
  assert.equal(data.size,1)
})

test('an incorrect digest fails before any change to the character',async t=>{
  const state=fresh(),before=structuredClone(state),bytes=archive(wig)
  serve(t,bytes)
  bytes[0]^=1
  await assert.rejects(applyPresetHair(state,item.id),/verification/)
  assert.deepEqual(state,before)
})

test('a verified archive with malformed curves also leaves the fallback intact',async t=>{
  const state=fresh(),before=structuredClone(state)
  serve(t,archive(Uint8Array.of(1)))
  await assert.rejects(applyPresetHair(state,item.id),/Invalid wig/)
  assert.deepEqual(state,before)
})
