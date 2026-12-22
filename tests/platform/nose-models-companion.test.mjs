// The nose-fit models through Companion: the release download's redirect rule (services/package-download.mjs) and
// the route gate that keeps an older Companion from being asked for a route it does not know.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {downloadVerified} from '../../services/package-download.mjs'
import {models,modelRoute,supportsPackageRoute,noseModelsProtocol,mouthParserProtocol,setupModels} from '../../services/package-catalog.mjs'
import {capabilities} from '../../companion/main.mjs'

const body='abc',sha=createHash('sha256').update(body).digest('hex')
// The catalog entry with a three-byte stand-in payload: the URL (and so the redirect rule) is the real one.
const stub=id=>({...models[id],bytes:body.length,sha256:sha})
const asset='https://release-assets.githubusercontent.com/github-production-release-asset/1/2?sp=r&sig=x'

// fetch stub: the first request answers 302 -> `to`; the next one answers the payload.
function redirecting(t,to){
  const seen=[]
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    seen.push(String(url))
    assert.equal(init.redirect,'manual')
    return seen.length===1?new Response(null,{status:302,headers:{location:to}}):new Response(body)
  })
  return seen
}
async function temp(t){
  const dir=await mkdtemp(join(tmpdir(),'nose-download-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  return dir
}

test('the nose models download from the fork release through GitHub\'s release-asset host',async t=>{
  assert.equal(models['nose-face'].url,'https://github.com/ZacxDev/humanoit/releases/download/nose-models-v1/nose-face.onnx')
  for(const to of [asset,'https://objects.githubusercontent.com/github-production-release-asset-2e65be/1/2']){
    const dir=await temp(t),path=join(dir,'nose-face.onnx')
    const seen=redirecting(t,to)
    await downloadVerified(path,stub('nose-face'),()=>{})
    assert.deepEqual(seen,[models['nose-face'].url,to])
    assert.equal(await readFile(path,'utf8'),body)
    t.mock.restoreAll()
  }
})

test('other GitHub paths and other redirect hosts stay refused',async t=>{
  const cases=[
    // Another repository's release, through the same asset host.
    ['https://github.com/someone/else/releases/download/v1/x.onnx',asset],
    // The fork, but not a release download.
    ['https://github.com/ZacxDev/humanoit/archive/refs/heads/main.zip',asset],
    // The fork's release, sent somewhere other than GitHub's asset hosts.
    ['https://github.com/ZacxDev/humanoit/releases/download/nose-models-v1/nose-face.onnx','https://example.org/nose-face.onnx'],
    ['https://github.com/ZacxDev/humanoit/releases/download/nose-models-v1/nose-face.onnx','https://release-assets.githubusercontent.com.example.org/x'],
    // GitHub's raw host serves any repository's files: not a release asset.
    ['https://github.com/ZacxDev/humanoit/releases/download/nose-models-v1/nose-face.onnx','https://raw.githubusercontent.com/someone/else/main/x.onnx'],
    // Plain HTTP to the right host.
    ['https://github.com/ZacxDev/humanoit/releases/download/nose-models-v1/nose-face.onnx','http://release-assets.githubusercontent.com/x']
  ]
  for(const [url,to] of cases){
    const dir=await temp(t)
    redirecting(t,to)
    await assert.rejects(downloadVerified(join(dir,'m'),{...stub('nose-face'),url},()=>{}),/Unexpected publisher redirect/)
    t.mock.restoreAll()
  }
})

test('nose model routes are offered only to a Companion that advertises them',()=>{
  const nose=modelRoute('nose-face'),face=modelRoute('face')
  for(const service of [undefined,{},{api:1,security:1,tools:true,library:1},{noseModels:noseModelsProtocol+1}])
    assert.equal(supportsPackageRoute(nose,service),false,JSON.stringify(service))
  assert.equal(supportsPackageRoute(nose,{noseModels:noseModelsProtocol}),true)
  // MediaPipe routes are unchanged for older Companions.
  assert.equal(supportsPackageRoute(face,{api:1}),true)
})

test('this Companion advertises the nose routes it serves (the client gate accepts every one)',async()=>{
  const {packages}=await capabilities('packages')
  assert.equal(packages.noseModels,noseModelsProtocol)
  for(const id of ['nose-face','nose-crop','nose-chin'])assert.equal(supportsPackageRoute(modelRoute(id),packages),true,id)
})

test('editor-files download: models an older Companion cannot serve are withheld and named, not requested',()=>{
  const ids=r=>[r.models.map(m=>m.id),r.withheld.map(m=>m.id)]
  const all=['face','pose','hair','hand','segment','nose-face','nose-crop','nose-chin','anatomy','mouthParser']
  const current={noseModels:noseModelsProtocol,mouthParser:mouthParserProtocol}
  // Without a Companion record (desktop, development) every route is local.
  assert.deepEqual(ids(setupModels([],undefined)),[all,[]])
  // An older Companion: the nose models and the mouth parser wait for its update.
  assert.deepEqual(ids(setupModels([],{api:1,security:1,library:1})),
    [['face','pose','hair','hand','segment','anatomy'],['nose-face','nose-crop','nose-chin','mouthParser']])
  // A Companion with the nose routes but not the mouth parser's.
  assert.deepEqual(ids(setupModels([],{noseModels:noseModelsProtocol})),[all.filter(id=>id!=='mouthParser'),['mouthParser']])
  assert.deepEqual(ids(setupModels([],current)),[all,[]])
  // Installed models and, for reference-only setups, converted files are not fetched.
  assert.deepEqual(ids(setupModels(['face','nose-crop'],{api:1},{referenceOnly:true})),
    [['pose','hair','hand','segment'],['nose-face','nose-chin']])
  assert.deepEqual(setupModels([],{api:1}).withheld.map(m=>m.title),
    ['Nose fit · face landmarks','Nose fit · nose landmarks','Nose fit · chin landmarks','Mouth parts'])
  assert.equal(setupModels([],{api:1}).models[0].route,modelRoute('face'))
})

test('the mouth-parser route is offered only to a Companion that advertises it, and this Companion does',async()=>{
  const route=modelRoute('mouthParser')
  for(const service of [undefined,{},{api:1,security:1,tools:true,library:1},{noseModels:noseModelsProtocol},{mouthParser:mouthParserProtocol+1}])
    assert.equal(supportsPackageRoute(route,service),false,JSON.stringify(service))
  assert.equal(supportsPackageRoute(route,{mouthParser:mouthParserProtocol}),true)
  const {packages}=await capabilities('packages')
  assert.equal(packages.mouthParser,mouthParserProtocol)
  assert.equal(supportsPackageRoute(route,packages),true)
})
