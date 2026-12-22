import {test} from 'node:test'
import assert from 'node:assert/strict'
import {pagePack} from '../../src/platform/web/page-pack.js'
import {hasPackageFile,packFetch,setPackageInventory,usePageReader} from '../../src/platform/pack-reader.js'
import {loadAthleticBody} from '../../src/epic/definition.js'
import {acquireBodyDetail} from '../../src/skin/body-detail.js'

test('absent optional shape and skin maps are never requested',async t=>{
  const request=t.mock.method(globalThis,'fetch',async()=>{throw Error('Unexpected request')})
  setPackageInventory(['Skin/surface-3-2048.bin'])
  assert.equal(hasPackageFile('Skin/surface-3-2048.bin'),true)
  assert.equal(await loadAthleticBody({}),null)
  assert.equal(await acquireBodyDetail(),null)
  assert.equal(request.mock.callCount(),0)
  request.mock.mockImplementation(async()=>new Response(new Uint8Array(2048*2048*4)))
  const detail=await acquireBodyDetail(3)
  assert.equal(detail.index,3)
  detail.release()
  assert.equal(request.mock.callCount(),1)
  assert.match(request.mock.calls[0].arguments[0],/body-detail\/3$/)
})

test('embedded readers deny missing, invalid and unknown files without forwarding to HTTP',async t=>{
  const request=t.mock.method(globalThis,'fetch',async()=>{throw Error('Unexpected request')})
  const calls=[]
  const reader=pagePack(['Runtime/epic/form-v1.bin'],key=>{calls.push(key);return new Uint8Array(1)})
  globalThis.location=new URL('https://editor.test/editor')
  usePageReader(reader)
  t.after(()=>{usePageReader(null);delete globalThis.location})
  for(const name of ['/api/humanoit/projects','/api/humanoit/athletic-body','/api/humanoit/body-detail/2','/epic/form-v1.bin']){
    const response=await packFetch(name)
    assert.equal(response.status,404)
    assert.match(response.headers.get('cache-control'),/no-store/)
  }
  assert.deepEqual(calls,['Runtime/epic/form-v1.bin'])
  assert.throws(()=>packFetch('https://outside.test/epic/form-v1.bin'))
  assert.throws(()=>packFetch('/epic/form-v1.bin',{method:'POST'}))
  assert.throws(()=>packFetch('/api/humanoit/grooms?file=private'))
  assert.equal((await packFetch('/api/humanoit/grooms')).status,404)
  await assert.rejects(packFetch('/api/humanoit/grooms',{signal:AbortSignal.abort()}),{name:'AbortError'})
  reader.close()
  await assert.rejects(packFetch('/epic/form-v1.bin'),/closed/)
  assert.equal(request.mock.callCount(),0)
})

test('blocked registration uses the page reader only when no old worker controls the editor',async t=>{
  const {controlPack}=await import('../../src/platform/web/pack-control.js')
  const origin='https://editor.test'
  const denied=new DOMException('Registration denied','SecurityError')
  const sw={controller:null,register:async()=>{throw denied}}
  const before=Object.getOwnPropertyDescriptor(navigator,'serviceWorker')
  Object.defineProperty(navigator,'serviceWorker',{configurable:true,value:sw})
  globalThis.location=new URL(origin+'/editor')
  t.after(()=>{
    if(before)Object.defineProperty(navigator,'serviceWorker',before)
    else delete navigator.serviceWorker
    delete globalThis.location
  })
  assert.equal(await controlPack(),null)
  sw.controller={scriptURL:origin+'/pack-worker.js'}
  await assert.rejects(controlPack(),{name:'SecurityError'})
  sw.controller={scriptURL:origin+'/other.js'}
  await assert.rejects(controlPack(),/Unexpected service worker/)
})
