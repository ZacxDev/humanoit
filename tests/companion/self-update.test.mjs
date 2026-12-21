import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {createHash,randomUUID} from 'node:crypto'
import {mkdir,mkdtemp,readFile,realpath,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {zipSync} from 'fflate'
import {buildCli} from '../../companion/cli-build.mjs'
import {companionServer} from '../../companion/main.mjs'
import {managedServer,prepareRelease,releaseItem} from '../../companion/update.mjs'
import {unpackRelease} from '../../companion/unpack.mjs'
import {stageLocalCompanion} from '../../scripts/local-companion.mjs'

const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
async function fixture(t){
  const root=await mkdtemp(join(await realpath(tmpdir()),'humanoit-update-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const web=join(root,'web')
  await mkdir(join(web,'companion'),{recursive:true})
  const assets=[]
  await buildCli(({fileName,source})=>assets.push(writeFile(join(web,fileName),source)))
  await Promise.all(assets)
  const item=await stageLocalCompanion(web,root)
  return {root,item,web}
}

test('CLI replaces the service, keeps the paired tab and rejects arbitrary releases',async t=>{
  const {root,item}=await fixture(t)
  const cwd=process.cwd()
  const old='0123456789abcdef'
  const server=await managedServer(join(root,old),companionServer,{port:0,grantFile:join(root,'test-grants.json')})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>{process.chdir(cwd);server.close();server.closeAllConnections()})
  const local='http://127.0.0.1:'+server.address().port,origin='http://127.0.0.1:5850'
  const page=await (await fetch(local+'/connect?'+new URLSearchParams({origin,nonce:randomUUID()}))).text()
  const challenge=page.match(/'X-Humanoit-Approval':'([\w-]+)'/)[1]
  const {token}=await (await fetch(local+'/v1/approve',{method:'POST',headers:{origin:local,'X-Humanoit-Approval':challenge}})).json()
  const headers={origin,authorization:'Bearer '+token}
  const status=async()=> (await (await fetch(local+'/v1/status?feature=packages',{headers})).json()).capabilities.packages
  const update=(digest=item.sha256,body)=>fetch(local+'/v1/update',{method:'POST',headers:{...headers,'X-Humanoit':digest},body})
  assert.equal((await status()).release,old)
  assert.equal((await fetch(local+'/v1/update',{method:'POST',headers:{origin}})).status,401)
  assert.equal((await update('../file')).status,400)
  assert.equal((await update(item.sha256,'payload')).status,400)
  assert.equal((await update('f'.repeat(64))).status,500)
  assert.equal((await status()).release,old)
  assert.equal((await update()).status,429)
  await new Promise(resolve=>setTimeout(resolve,3050))
  assert.equal((await update()).status,200)
  assert.equal((await status()).release,item.sha256.slice(0,16))
  assert.equal((await status()).updates,'local')
  assert.equal((await update()).status,200)
})

test('tampered downloads, ambiguous paths and changed installed code cannot activate',async t=>{
  const {root,item}=await fixture(t)
  const manifest={protocol:1,downloads:[item]}
  assert.throws(()=>releaseItem(manifest,'f'.repeat(64)))
  assert.throws(()=>releaseItem({...manifest,downloads:[{...item,file:'../x'}]},item.sha256))
  const archive=await readFile(join(root,'.local',item.file))
  const dir=await unpackRelease(root,item,archive)
  await writeFile(join(dir,'companion/main.mjs'),'changed')
  await assert.rejects(prepareRelease(root,'local',item.sha256),/changed/)
  archive[0]^=1
  await assert.rejects(unpackRelease(root,item,archive),/checksum/)
  const unsafe=zipSync({'Humanoit Companion/../../outside':Buffer.from('bad')})
  await assert.rejects(unpackRelease(root,{size:unsafe.length,sha256:hash(unsafe)},unsafe),/archive entry/)
})

test('hosted updates use the baked HTTPS origin and verify the redirected archive',async t=>{
  const root=await mkdtemp(join(await realpath(tmpdir()),'humanoit-hosted-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const origin='https://humanoit.dev'
  const assets=new Map()
  await buildCli(({fileName,source})=>assets.set(fileName,source),origin)
  const manifest=assets.get('companion/manifest.json')
  const [item]=JSON.parse(manifest).downloads
  const source=assets.get('companion/'+item.file)
  let host='malicious.example'
  const seen=[]
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    assert.equal(options.redirect,String(url).endsWith('manifest.json')?'error':'manual')
    seen.push(String(url))
    if(String(url)===origin+'/companion/manifest.json')return new Response(manifest)
    if(String(url)===origin+'/companion/'+item.file)return Response.redirect('https://'+host+'/object',307)
    if(String(url)==='https://bucket.t3.storageapi.dev/object')return new Response(source)
    assert.fail('Unexpected download')
  })
  await assert.rejects(prepareRelease(root,origin,'a'.repeat(64)),/Unrecognized/)
  assert.equal(seen.length,1)
  await assert.rejects(prepareRelease(root,origin,item.sha256),/redirect/)
  assert.ok(!seen.some(url=>url.includes('malicious.example')))
  host='bucket.t3.storageapi.dev'
  const dir=await prepareRelease(root,origin,item.sha256)
  assert.deepEqual(JSON.parse(await readFile(join(dir,'companion/origin.json'))),{origin})
})
