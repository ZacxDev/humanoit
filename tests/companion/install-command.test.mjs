import {test} from 'node:test'
import assert from 'node:assert/strict'
import {spawn,execFile} from 'node:child_process'
import {createHash} from 'node:crypto'
import {promisify} from 'node:util'
import {once} from 'node:events'
import {createServer} from 'node:http'
import {mkdir,mkdtemp,readdir,readFile,realpath,rm,stat,symlink,unlink,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {unzipSync,zipSync,strToU8} from 'fflate'
import {buildCli} from '../../companion/cli-build.mjs'
import {companionCommand} from '../../src/platform/web/install-command.js'

const origin='http://localhost:5848'
const sha256='0123456789abcdef'.repeat(4)
const file='humanoit-companion-cli-'+sha256.slice(0,16)+'.zip'
const data=(extra={})=>({protocol:1,downloads:[{platform:'cli',arch:'any',size:15000,sha256,file,...extra}]})
const hash=bytes=>createHash('sha256').update(bytes).digest('hex')

test('copy one command pinned to this editor and download, without evaluating manifest text',()=>{
  for(const platform of ['macos','windows','linux']){
    const {command,terminal}=companionCommand(data({url:'https://unexpected.example',label:'$unexpected'}),origin,platform)
    assert.equal(terminal,platform==='windows'?'PowerShell':'Terminal')
    assert(command.includes(origin+'/companion/'+file))
    assert(!command.includes('unexpected'))
    assert(!/[\r\n]/.test(command))
    assert(command.indexOf('curl')<command.indexOf(sha256))
    assert(command.indexOf(sha256)<command.indexOf('install.mjs'))
    assert(command.includes("--proto-redir '=https' --max-redirs 1 --max-filesize 20000000"))
    const runtime=command.indexOf('https://nodejs.org/dist/')
    assert(runtime>command.indexOf(sha256))
    assert(runtime<command.indexOf(platform==='windows'?'tar.exe -xf':'tar -xzf'))
    // Node.js lands in the data root, honoring HUMANOIT_HOME like the installer.
    assert(command.includes(platform==='windows'?"$env:HUMANOIT_HOME } else { Join-Path $HOME 'Humanoit' }) 'Tools'":'tools="${HUMANOIT_HOME:-${HOME:?}/Humanoit}/Tools"'))
    assert(!/sudo|\bwinget\b|\bbrew\b|Invoke-Expression|\biex\b/i.test(command))
  }
  assert.match(companionCommand(data(),'https://editor.example','macos').command,/https:\/\/editor\.example\//)
  for(const host of ['https://example.org/path','http://editor.example',"https://example.org';exit",origin+'\n','file:///tmp'])
    assert.throws(()=>companionCommand(data(),host,'macos'))
  for(const extra of [{file:'../bad'},{sha256:sha256+"';exit"},{sha256:'a'.repeat(64)},{sha256:[sha256]},{size:0},{size:50000000},
    {installerSha256:"';exit"},{installerSha256:[sha256]},{installerSha256:null}])
    assert.throws(()=>companionCommand(data(extra),origin,'macos'))
  assert.throws(()=>companionCommand({protocol:1,downloads:[]},origin,'macos'))
})

const run=promisify(execFile)
const windows=process.platform==='win32'
const mac=process.platform==='darwin'
async function localCommand(t){
  const home=await realpath(await mkdtemp(join(tmpdir(),'humanoit bootstrap-')))
  t.after(()=>rm(home,{recursive:true,force:true}))
  const bytes=zipSync({'Humanoit Companion/install.mjs':strToU8('console.log("BOOT "+process.execPath)')})
  const sha256=createHash('sha256').update(bytes).digest('hex')
  const file='humanoit-companion-cli-'+sha256.slice(0,16)+'.zip'
  const server=createServer((req,res)=>res.end(bytes))
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  const {command}=companionCommand(data({size:bytes.length,sha256,file}),'http://127.0.0.1:'+server.address().port,mac?'macos':'linux')
  const env={HOME:home,TMPDIR:home,PATH:home+':'+process.env.PATH}
  const start=()=>run(mac?'/bin/zsh':'/bin/sh',['-c',command],{env,cwd:home})
  return {home,start,env}
}

test('the copied command stops on a relative HUMANOIT_HOME before downloading or writing files',async t=>{
  const guard={macos:'case "${HUMANOIT_HOME:-/}" in /*) ;; *)',linux:'case "${HUMANOIT_HOME:-/}" in /*) ;; *)',
    windows:"if ($env:HUMANOIT_HOME -and $env:HUMANOIT_HOME -notmatch '^([A-Za-z]:[\\\\/]|[\\\\/]{2})') { throw"}
  for(const platform of ['macos','windows','linux']){
    const {command}=companionCommand(data({installerSha256:sha256}),origin,platform)
    const at=command.indexOf(guard[platform])
    assert(at>0,platform)
    // Nothing that reads HUMANOIT_HOME, downloads or creates a folder comes first.
    assert.doesNotMatch(command.slice(0,at),/HUMANOIT_HOME|curl|mktemp|New-Item|CreateDirectory|Join-Path|cd /,platform)
  }
  if(windows)return
  const {home,start,env}=await localCommand(t)
  await symlink(process.execPath,join(home,'node'))
  const before=await readdir(home)
  for(const value of ['relative','./Humanoit','../Humanoit']){
    env.HUMANOIT_HOME=value
    await assert.rejects(start(),error=>{
      assert.equal(error.code,1)
      assert.match(error.stderr,/HUMANOIT_HOME requires an absolute path/)
      assert.doesNotMatch(error.stdout,/BOOT/)
      return true
    })
    assert.deepEqual(await readdir(home),before)
  }
  // An absolute root still installs, and into that root only.
  env.HUMANOIT_HOME=join(home,'Chosen root')
  assert((await start()).stdout.includes('BOOT '+process.execPath))
  assert(!(await readdir(home)).includes('Humanoit'))
})

test('the copied command uses a compatible installed Node without touching a private runtime', {skip:windows},async t=>{
  const {home,start}=await localCommand(t)
  await symlink(process.execPath,join(home,'node'))
  assert((await start()).stdout.includes('BOOT '+process.execPath))
  assert(!(await readdir(home)).includes('Humanoit'))
})

test('a failed runtime probe triggers a verified install and a corrupt archive cannot run', {skip:windows},async t=>{
  const {home,start,env}=await localCommand(t)
  await writeFile(join(home,'node'),'#!/bin/sh\nexit 1\n',{mode:0o700})
  // Serve the real loopback ZIP. Keep the runtime request offline.
  env.SYSTEM_PATH=process.env.PATH
  await writeFile(join(home,'curl'),[
    '#!/bin/sh',
    'case "$*" in',
    '*https://nodejs.org/dist/*) echo invalid > node.tgz;;',
    '*) PATH="$SYSTEM_PATH" exec curl "$@";;',
    'esac'
  ].join('\n'),{mode:0o700})
  await assert.rejects(start(),error=>{
    assert.match(error.stdout,/node.tgz: FAILED/)
    assert(!error.stdout.includes('BOOT '))
    return true
  })
  assert(!(await readdir(home)).includes('Humanoit'))
})

test('download Node from the publisher once, verify reuse and reject a changed executable', {
  skip:windows||process.env.COMPANION_FETCH_NODE!=='1'
},async t=>{
  const {home,start}=await localCommand(t)
  await writeFile(join(home,'node'),'#!/bin/sh\nexit 1\n',{mode:0o700})
  const first=await start()
  const binary=first.stdout.match(/^BOOT (.+)$/m)?.[1]
  assert(binary?.startsWith(join(home,'Humanoit','Tools','node-v')))
  assert.equal(await realpath(binary),binary)
  assert.match(first.stdout,/node.tgz: OK/)
  const second=await start()
  assert(second.stdout.includes('BOOT '+binary))
  assert(!second.stdout.includes('node.tgz'))
  await unlink(binary)
  await writeFile(binary,'#!/bin/sh\necho BOOT hacked\n',{mode:0o700})
  await assert.rejects(start(),error=>{
    assert.match(error.stderr,/Check the cached runtime/)
    assert(!error.stdout.includes('BOOT '))
    return true
  })
})

test('the browser build needs no native launcher and has no deployment grant by default',async()=>{
  const built=new Map()
  await buildCli(({fileName,source})=>built.set(fileName,source))
  const manifest=JSON.parse(built.get('companion/manifest.json'))
  assert.equal(manifest.downloads.length,1)
  const archive=built.get('companion/'+manifest.downloads[0].file)
  assert.equal(companionCommand(manifest,origin,'macos').size,archive.length)
  const files=unzipSync(archive)
  const [item]=manifest.downloads
  assert.equal(item.installerSha256,hash(files['Humanoit Companion/install.mjs']))
  for(const platform of ['macos','windows','linux']){
    const {command}=companionCommand(manifest,origin,platform)
    assert(command.includes("Companion/"+item.sha256.slice(0,16)))
    assert(command.includes(platform==='windows'?'$env:HUMANOIT_HOME':'${HUMANOIT_HOME:-${HOME:?}/Humanoit}/Companion/'))
    assert(command.includes(item.installerSha256))
    assert(command.indexOf(item.installerSha256)<command.indexOf('curl'))
    assert(command.includes('humanoit-node.'))
    if(platform==='windows'){
      assert(command.includes('Get-FileHash -Algorithm SHA256 -LiteralPath $entry'))
      assert(command.includes("$bundle=Join-Path $tmp 'node.zip'"))
    }
  }
  for(const path of ['install.mjs','companion/main.mjs','companion/windows/setup.mjs','mcp/server.mjs'])
    assert(files['Humanoit Companion/'+path]?.length)
  assert(!Object.keys(files).some(name=>/origin\.json|\/bin\/|\.app\/|\/PrivateAssets\//.test(name)))
})

test('the same command recovers interrupted setup, then starts the verified copy offline without setup', {skip:windows},async t=>{
  const home=await realpath(await mkdtemp(join(tmpdir(),"humanoit's home-")))
  t.after(()=>rm(home,{recursive:true,force:true}))
  const built=new Map()
  await buildCli(({fileName,source})=>built.set(fileName,source))
  const manifest=JSON.parse(built.get('companion/manifest.json'))
  const [item]=manifest.downloads
  const release=join(home,'Humanoit','Companion',item.sha256.slice(0,16))
  const server=createServer((req,res)=>res.end(built.get('companion/'+item.file)))
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  const base='http://127.0.0.1:'+server.address().port
  const {command}=companionCommand(manifest,base,mac?'macos':'linux')
  // Keep all setup inside this temporary home. Exercise the real entry point
  // without ever listening on the user's Companion port.
  const hook=join(home,'offline.mjs')
  await writeFile(hook,"import {Server} from 'node:net'\nServer.prototype.listen=function(port){console.log('BOOT '+port);return this}")
  const python=join(home,'test-python')
  const env={HOME:home,TMPDIR:home,PATH:home+':'+process.env.PATH,HUMANOIT_CHARACTER_PYTHON:python,
    NODE_OPTIONS:'--import='+pathToFileURL(hook).href}
  await symlink(process.execPath,join(home,'node'))
  const start=(text=command)=>run(mac?'/bin/zsh':'/bin/sh',['-c',text],{cwd:home,env,timeout:30000})
  await assert.rejects(start(),error=>/HUMANOIT_CHARACTER_PYTHON/.test(error.stderr))
  server.close()
  const main=join(release,'companion/main.mjs')
  const installed=await stat(main)
  for(const name of ['curl','unzip','mktemp'])
    await writeFile(join(home,name),'#!/bin/sh\nexit 99\n',{mode:0o700})
  await writeFile(python,'#!/bin/sh\nexit 0\n',{mode:0o700})
  const resumed=await start()
  assert.match(resumed.stdout,/Preparing local tools/)
  assert.match(resumed.stdout,/BOOT 5868/)
  await unlink(python)
  const shortcut=resumed.stdout.match(/^To restart later, run (.+)$/m)?.[1]
  assert(shortcut?.includes(item.installerSha256))
  for(const text of [command,shortcut]){
    const {stdout}=await start(text)
    assert.match(stdout,/Starting Humanoit Companion from/)
    assert.match(stdout,/BOOT 5868/)
    assert.doesNotMatch(stdout,/Preparing local tools|installed in/)
  }
  if(mac){
    await writeFile(join(home,'sha256sum'),'#!/bin/sh\nexec shasum -a 256 "$@"\n',{mode:0o700})
    const linux=companionCommand(manifest,base,'linux').command
    const {stdout}=await run('/bin/sh',['-c',linux],{cwd:home,env,timeout:30000})
    assert.match(stdout,/BOOT 5868/)
  }
  assert.deepEqual(await readdir(join(home,'Humanoit/Companion')),[item.sha256.slice(0,16)])
  assert.equal((await stat(main)).ino,installed.ino)
  // A missing private runtime must never overwrite files in the calling folder.
  await unlink(join(home,'mktemp'))
  await unlink(join(home,'node'))
  await writeFile(join(home,'node'),'#!/bin/sh\nexit 1\n',{mode:0o700})
  await writeFile(join(home,'node.tgz'),'keep this')
  await writeFile(join(home,'curl'),'#!/bin/sh\necho invalid > node.tgz\n',{mode:0o700})
  await assert.rejects(start(),error=>/node.tgz: FAILED/.test(error.stdout))
  assert.equal(await readFile(join(home,'node.tgz'),'utf8'),'keep this')
  const arch=(await run('uname',['-m'])).stdout.trim()
  const pkg=command.match(/pkg=(node-[^;]+)/g).find(value=>value.endsWith(/arm64|aarch64/.test(arch)?'-arm64':'-x64'))
  const tools=join(home,'Humanoit/Tools',pkg.slice(4),'bin')
  await mkdir(tools,{recursive:true})
  await writeFile(join(tools,'node'),'#!/bin/sh\necho UNVERIFIED\n',{mode:0o700})
  await assert.rejects(start(),error=>/Check the cached runtime/.test(error.stderr)&&!error.stdout.includes('UNVERIFIED'))
  await unlink(join(home,'node'))
  await symlink(process.execPath,join(home,'node'))
  for(const file of [main,join(release,'install.mjs')]){
    await writeFile(file,'console.log("UNVERIFIED")')
    for(const text of [command,shortcut]){
      await assert.rejects(start(text),error=>{
        assert.match(error.stderr+error.stdout,/changed|FAILED|did NOT match/)
        assert(!error.stdout.includes('UNVERIFIED'))
        return true
      })
    }
    assert.equal(await readFile(file,'utf8'),'console.log("UNVERIFIED")')
  }
})

test('failed or corrupt downloads cannot get as far as unpacking', {skip:process.platform==='win32'},async t=>{
  const server=createServer((req,res)=>res.writeHead(status).end('corrupt download'))
  let status=200
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  const base='http://127.0.0.1:'+server.address().port
  const {command}=companionCommand(data(),base,process.platform==='darwin'?'macos':'linux')
  for(status of [200,404]){
    const home=await mkdtemp(join(tmpdir(),'humanoit test-'))
    t.after(()=>rm(home,{recursive:true,force:true}))
    const child=spawn('/bin/sh',['-c',command],{cwd:home,env:{HOME:home,TMPDIR:home,PATH:process.env.PATH}})
    let output=''
    for(const stream of [child.stdout,child.stderr])stream.on('data',chunk=>{output+=chunk})
    const [code]=await once(child,'close')
    assert.notEqual(code,0)
    assert.match(output,status===200?/FAILED|did NOT match/:/404/)
    assert(!(await readdir(home)).includes('Humanoit'))
  }
})
