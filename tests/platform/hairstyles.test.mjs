import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {mkdir,mkdtemp,readdir,rm,symlink,truncate,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import {zipSync,strToU8} from 'fflate'
import {projectMiddleware} from '../../services/projects.mjs'
import {projectStore} from '../../src/app/project-catalog.js'
import {createProjectStore} from '../../src/platform/web/project-store.js'
import {hairstyleLimit} from '../../src/platform/hairstyles.js'
import {settings} from '../../src/hair-studio/curves.js'
import {readStyle} from '../../src/hair-studio/bake.js'

const name='Test 01 · Երևան & #1',file=name+'.HAIR',preview=name+'.jpg'
const style=zipSync({'style.json':strToU8(JSON.stringify({version:1,color:'#ac7957',groom:settings('waves')}))})
const jpg=Uint8Array.from([255,216,255,217])
const invalid=['../out.hair','A\\b.hair','A/b.hair','CON.hair','.private.hair','stray.jpg','a.hair\0','x'.repeat(251)+'.hair']

async function local(t,projectsOnly=false){
  const root=await mkdtemp(join(tmpdir(),'humanoit-library-'))
  const projects=join(root,'Projects'),dir=join(projects,'Hairstyles')
  const server=createServer(projectMiddleware(projects))
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  t.after(async()=>{server.close();await rm(root,{recursive:true,force:true})})
  const origin='http://127.0.0.1:'+server.address().port
  const request=globalThis.fetch
  t.mock.method(globalThis,'fetch',async(path,options)=>{
    assert.equal(options.cache,'no-store')
    assert.equal(options.mode,'same-origin')
    assert.equal(options.redirect,'error')
    assert.equal(options.headers['X-Humanoit'],'projects')
    if(projectsOnly)assert.equal(path.split('?')[0],'/api/humanoit/projects')
    else{
      assert.equal(options.method,'GET')
      assert.ok(path.startsWith('/api/humanoit/projects/hairstyles'))
    }
    return request(origin+path.slice('/api/humanoit/projects'.length),{...options,headers:{...options.headers,Origin:origin}})
  })
  return {projects,root,dir,origin,get:(suffix='',init)=>request(origin+'/hairstyles'+suffix,init)}
}

test('the shared HTTP client preserves project saves, reads and expected versions',async t=>{
  await local(t,true)
  const path='Sample.humanoit'
  const body=zipSync({'project.json':strToU8(JSON.stringify({preset:'asian',name:'Sample'}))})
  const saved=await projectStore.save(path,body)
  const [listed]=await projectStore.list()
  assert.equal(listed.file,path)
  assert.equal(listed.version,saved.version)
  const opened=await projectStore.read(path)
  assert.deepEqual(opened.bytes,body)
  assert.equal(opened.version,saved.version)
  const next=await projectStore.save(path,body,opened.version)
  assert.notEqual(next.version,saved.version)
  await assert.rejects(projectStore.save(path,body,saved.version),{status:409})
})

test('local collection lists only metadata, loads a versioned style and leaves the folder alone',async t=>{
  const {projects,dir}=await local(t)
  assert.deepEqual(await projectStore.listHairstyles(),[])
  await assert.rejects(readdir(projects),{code:'ENOENT'})
  await mkdir(projects)
  assert.deepEqual(await projectStore.listHairstyles(),[])
  assert.deepEqual(await readdir(projects),[])
  await mkdir(dir)
  await writeFile(join(dir,file),style)
  await writeFile(join(dir,preview),jpg)
  await writeFile(join(dir,'Empty.hair'),'')
  await writeFile(join(dir,'.hidden.hair'),style)
  await writeFile(join(dir,'stray.jpg'),jpg)
  await mkdir(join(dir,'folder.hair'))
  const rows=await projectStore.listHairstyles()
  assert.equal(rows.length,1)
  const [row]=rows
  assert.deepEqual(row,{file,name,updated:row.updated,size:style.length,version:row.version,hasThumbnail:true})
  assert.ok(row.updated>0&&row.version)
  assert.deepEqual(await projectStore.readHairstyle(row,true),jpg)
  const bytes=await projectStore.readHairstyle(row)
  assert.deepEqual(bytes,style)
  assert.equal(readStyle(bytes).groom.cut,'waves')
  await writeFile(join(dir,file),style.slice(0,12))
  for(const thumbnail of [false,true])await assert.rejects(projectStore.readHairstyle(row,thumbnail),{status:409})
  await rm(join(dir,file))
  await assert.rejects(projectStore.readHairstyle(row),{status:404})
})

test('local access is read-only, same-origin and confined to safe leaf names',async t=>{
  const {dir,origin,get}=await local(t)
  await mkdir(dir,{recursive:true})
  const headers={'X-Humanoit':'projects',Origin:origin}
  assert.equal((await get()).status,403)
  assert.equal((await get('',{headers:{...headers,Origin:'https://example.com'}})).status,403)
  assert.equal((await get('?thumbnail=1',{headers:{'Sec-Fetch-Site':'same-origin','Sec-Fetch-Dest':'image'}})).status,403)
  for(const method of ['POST','PUT','DELETE'])assert.equal((await get('',{headers,method})).status,405)
  for(const value of invalid)assert.equal((await get('?file='+encodeURIComponent(value),{headers})).status,400)
  assert.deepEqual(await readdir(dir),[])
})

test('invalid or oversized styles and thumbnails cannot block a working sibling',async t=>{
  const {dir}=await local(t)
  await mkdir(dir,{recursive:true})
  await writeFile(join(dir,file),style)
  await writeFile(join(dir,'Bad.hair'),'bad data')
  await writeFile(join(dir,'Huge.hair'),'')
  await truncate(join(dir,'Huge.hair'),hairstyleLimit(false)+1)
  await writeFile(join(dir,preview),new Uint8Array(hairstyleLimit(true)+1))
  const rows=await projectStore.listHairstyles()
  assert.equal(rows.length,2)
  assert.ok(rows.every(row=>!row.hasThumbnail))
  const row=rows.find(value=>value.file===file)
  await assert.rejects(projectStore.readHairstyle(rows.find(row=>row.name==='Bad')),{status:400})
  await assert.rejects(projectStore.readHairstyle(row,true),{status:413})
  await writeFile(join(dir,preview),'invalid')
  await assert.rejects(projectStore.readHairstyle(row,true),{status:400})
  assert.deepEqual(await projectStore.readHairstyle(row),style)
})

test('local project and style folder links, style links and sidecar links are refused',{skip:process.platform==='win32'},async t=>{
  const {dir,projects,root}=await local(t)
  await symlink(root,projects)
  await assert.rejects(projectStore.listHairstyles(),{status:403})
  await rm(projects)
  await mkdir(projects)
  await symlink(root,dir)
  await assert.rejects(projectStore.listHairstyles(),{status:403})
  await rm(dir)
  await mkdir(dir)
  await writeFile(join(root,'outside'),jpg)
  await symlink(join(root,'outside'),join(dir,preview))
  await symlink(join(root,'outside'),join(dir,'Link.hair'))
  await writeFile(join(dir,file),style)
  const rows=await projectStore.listHairstyles()
  assert.equal(rows.length,1)
  assert.equal(rows[0].hasThumbnail,false)
  await assert.rejects(projectStore.readHairstyle(rows[0],true),{status:404})
  await rm(join(dir,file))
  await symlink(join(root,'outside'),join(dir,file))
  await assert.rejects(projectStore.readHairstyle(rows[0]),{status:404})
})

function workspace(){
  const files=new Map([[file,new File([style],file,{lastModified:20})],[preview,new File([jpg],preview)]])
  const reads=[]
  const dir={
    kind:'directory',name:'Hairstyles',keys:()=>files.keys(),
    resolve:async handle=>handle.name===root.unrelated?null:[handle.name],
    async getFileHandle(name,options){
      assert.equal(options?.create,undefined)
      const data=files.get(name)
      if(!data)throw new DOMException('Missing','NotFoundError')
      return {kind:'file',name,getFile:async()=>({
        size:data.size,lastModified:data.lastModified,
        async arrayBuffer(){
          reads.push(name)
          root.onRead?.()
          return data.arrayBuffer()
        }
      })}
    }
  }
  const root={
    files,reads,name:'Projects',permission:'granted',
    queryPermission:async()=>root.permission,
    requestPermission:()=>assert.fail('Unexpected prompt'),
    isSameEntry:async other=>other===root,
    resolve:async handle=>root.escape?['Nested',handle.name]:[handle.name],
    async getDirectoryHandle(name,options){
      assert.equal(name,dir.name)
      assert.equal(options?.create,undefined)
      if(root.permission!=='granted')throw new DOMException('Revoked','NotAllowedError')
      if(root.empty)throw new DOMException('Missing','NotFoundError')
      return dir
    }
  }
  return root
}
async function hosted(projects,next){
  const records=new Map()
  if(projects)records.set('workspace',{id:'first',projects})
  return createProjectStore({
    storage:async run=>run({get:key=>records.get(key),put:(value,key)=>records.set(key,value)}),
    pick:async()=>next||assert.fail('Unexpected picker'),notify:()=>{}
  })
}

test('hosted library does not prompt, create folders, read bodies on list, or fall back to HTTP',async t=>{
  t.mock.method(globalThis,'fetch',()=>assert.fail('Unexpected HTTP request'))
  assert.deepEqual(await (await hosted()).listHairstyles(),[])
  const projects=workspace()
  projects.permission='prompt'
  assert.deepEqual(await (await hosted(projects)).listHairstyles(),[])
  projects.permission='granted'
  projects.empty=true
  const store=await hosted(projects)
  assert.deepEqual(await store.listHairstyles(),[])
  projects.empty=false
  projects.files.set('Huge.hair',{size:hairstyleLimit(false)+1,lastModified:2})
  projects.files.set('Not a style.txt',{size:998,lastModified:11})
  const rows=await store.listHairstyles()
  assert.deepEqual(rows,[{file,name,updated:20,version:'20:'+style.length,hasThumbnail:true,size:style.length,folderId:'first'}])
  assert.deepEqual(projects.reads,[])
  assert.deepEqual(await store.readHairstyle(rows[0],true),jpg)
  assert.deepEqual(await store.readHairstyle(rows[0]),style)
  assert.deepEqual(projects.reads,[preview,file])
  projects.files.delete(preview)
  await assert.rejects(store.readHairstyle(rows[0],true),{status:404})
  projects.files.set(preview,{size:hairstyleLimit(true)+1,lastModified:11})
  assert.equal((await store.listHairstyles())[0].hasThumbnail,false)
  await assert.rejects(store.readHairstyle(rows[0],true),{status:413})
  assert.deepEqual(projects.reads,[preview,file])
})

test('hosted library checks path components, last modification, folder identity and revocation',async()=>{
  const projects=workspace(),next=workspace(),store=await hosted(projects,next)
  const [row]=await store.listHairstyles()
  for(const file of invalid)await assert.rejects(store.readHairstyle({...row,file}),{status:400})
  projects.escape=true
  await assert.rejects(store.listHairstyles(),{status:403})
  projects.escape=false
  projects.unrelated=file
  assert.deepEqual(await store.listHairstyles(),[])
  await assert.rejects(store.readHairstyle(row),{status:404})
  projects.unrelated=undefined
  projects.onRead=()=>projects.files.set(file,new File([style],file,{lastModified:55}))
  await assert.rejects(store.readHairstyle(row),{status:409})
  await assert.rejects(store.readHairstyle(row,true),{status:409})
  assert.deepEqual(projects.reads,[file])
  await store.choose()
  await assert.rejects(store.readHairstyle(row),{status:409})
  assert.deepEqual(next.reads,[])
  next.permission='denied'
  await assert.rejects(store.listHairstyles(),/access was denied/)
  assert.equal(store.connected,false)
  assert.deepEqual(await store.listHairstyles(),[])
})
