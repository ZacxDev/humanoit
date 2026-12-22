import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {gzipSync} from 'node:zlib'
import {mkdtemp,readFile,readdir,rm,symlink,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {characterBase,characterInstallSize,characterPackages,generatedKeys,missingCharacter,requiredKeys,sourceHost} from '../../services/character-catalog.mjs'
import {fetchSources,privateDirectory,unpackSources} from '../../services/character-download.mjs'
import {packageHandler} from '../../services/package-service.mjs'
import {installCharacter} from '../../services/character-install.mjs'

const digest=(bytes,hash='sha256')=>createHash(hash).update(bytes).digest('hex')
async function temp(t){
  const dir=await mkdtemp(join(tmpdir(),'humanoit-assembly-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  return dir
}
const raw=Buffer.from('abc0123456789'),archive=gzipSync(raw)
const member=(name,offset,bytes)=>({
  name,offset,bytes,pack:digest(raw,'sha1'),sha256:digest(raw.subarray(offset,offset+bytes)),
  expanded:raw.length,compressed:archive.length,remote:'UnrealEngine-123'
})
const items=[member('a',0,3),member('b',3,10)]
const options=()=>({signal:new AbortController().signal,progress:()=>{}})

test('the data-only catalog builds in dependency order and fully satisfies startup',()=>{
  const groups=Object.values(characterPackages)
  assert.equal(groups[0].id,'body')
  assert.equal(characterInstallSize(groups),145746981)
  assert.equal(generatedKeys.size,15)
  assert.equal(requiredKeys.length,15)
  assert.ok([...generatedKeys.keys()].every(key=>!key.endsWith('.wasm')))
  assert.deepEqual(missingCharacter(generatedKeys.keys()),[])
  assert.deepEqual(missingCharacter(requiredKeys.slice(1)),requiredKeys.slice(0,1))
  assert.equal(new Set(groups.flatMap(item=>item.sources.map(s=>s.pack))).size,21)
})

test('one pinned Epic archive serves both inputs, caches only verified members and repairs equal-size corruption',async t=>{
  const dir=await temp(t)
  let calls=0
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    assert.equal(url,sourceHost+'/UnrealEngine-123/'+items[0].pack)
    assert.equal(init.redirect,'error')
    calls++
    return new Response(archive,{headers:{'content-length':String(archive.length)}})
  })
  const paths=await fetchSources(dir,items,options())
  assert.equal(await readFile(paths.a,'utf8'),'abc')
  assert.equal(await readFile(paths.b,'utf8'),'0123456789')
  await fetchSources(dir,items,options())
  assert.equal(calls,1)
  await writeFile(paths.a,'bad')
  await fetchSources(dir,items,options())
  assert.equal(calls,2)
  assert.equal(await readFile(paths.a,'utf8'),'abc')
  assert.deepEqual((await readdir(dir)).sort(),items.map(item=>item.sha256).sort())
})

test('setup uses only pinned dependency packs and rejects oversized transfers',async t=>{
  const dir=await temp(t)
  assert.deepEqual(Object.keys(characterPackages),['body','head','rig','dna','maps'])
  const sources=Object.values(characterPackages).flatMap(group=>group.sources)
  assert.equal(new Set(sources.map(s=>s.name)).size,23)
  assert.ok(sources.every(s=>!s.direct&&s.remote&&s.pack))
  t.mock.method(globalThis,'fetch',async()=>new Response(Buffer.concat([archive,Buffer.alloc(1)])))
  await assert.rejects(fetchSources(dir,items,options()),/exceeded/)
  assert.deepEqual(await readdir(dir),[])
})

test('interruption, changed pack or bad member never publish an incomplete archive',async t=>{
  const dir=await temp(t)
  const stop=new AbortController()
  await assert.rejects(fetchSources(dir,items,{...options(),signal:stop.signal,
    receivePack:async()=>{stop.abort();return archive}}),{name:'AbortError'})
  await assert.rejects(unpackSources(items,archive.subarray(1)),/Incomplete/)
  await assert.rejects(unpackSources([{...items[0],pack:'0'.repeat(40)}],archive),/Unexpected/)
  await assert.rejects(fetchSources(dir,[items[0],{...items[1],sha256:'a'.repeat(64)}],
    {...options(),receivePack:async()=>archive}),/verification failed/)
  assert.deepEqual(await readdir(dir),[])
  await assert.rejects(installCharacter('constructor',{...options(),pack:dir,root:dir}),/Unknown/)
  await assert.rejects(installCharacter('maps',{...options(),pack:dir,root:dir}),/body model/)
})

test('the managed source cache rejects a linked directory',async t=>{
  const root=await temp(t),outside=await temp(t)
  await symlink(outside,join(root,'sources'),'junction')
  await assert.rejects(privateDirectory(root,'sources'),/link/)
  assert.deepEqual(await readdir(outside),[])
})

test('character setup accepts no URLs, request bodies, foreign origins or stale revisions',async t=>{
  const root=await temp(t),handler=packageHandler({root,pack:root})
  const server=createServer((req,res)=>handler(req,res,()=>res.writeHead(404).end()))
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>{server.close();server.closeAllConnections()})
  const origin='http://127.0.0.1:'+server.address().port
  const item=characterPackages.maps
  const post=(headers,body)=>fetch(origin+item.route,{method:'POST',headers:{origin,'x-humanoit':item.revision,...headers},body})
  assert.deepEqual(await (await fetch(origin+characterBase)).json(),{present:[],installed:[]})
  assert.equal((await fetch(origin+item.route+'?url=external')).status,404)
  assert.equal((await post({origin:'https://example.org'})).status,403)
  assert.equal((await post({'x-humanoit':'old'})).status,400)
  assert.equal((await post({},'path')).status,400)
  const result=await post({})
  assert.match(result.headers.get('content-type'),/ndjson/)
  assert.match(await result.text(),/body model/)
  assert.deepEqual(await readdir(root),[])
})
