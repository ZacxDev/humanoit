import test from 'node:test'
import assert from 'node:assert/strict'
import {commands} from '../../src/automation/files-protocol.js'
import {run} from '../../src/automation/files.js'
import {projectStore} from '../../src/app/project-catalog.js'

const accepts=(tool,args)=>commands['humanoit_'+tool].inputSchema.safeParse(args).success
test('project tools only accept workspace filenames and supported GLB options',()=>{
  for(const bad of ['.hidden','../outside','a/b','a\\b','/private','CON',' spaced','a\0b','a:b','a?b','']){
    assert(!accepts('open_project',{name:bad+'.humanoit'}))
    assert(!accepts('save_project',{name:bad}))
    assert(!accepts('save_project',{expectedFile:bad+'.humanoit'}))
    assert(!accepts('export',{name:bad,preset:'game'}))
  }
  for(const ext of ['humanoit','forma','ultrahuman'])assert(accepts('open_project',{name:'Arpi 01.'+ext}))
  assert(!accepts('open_project',{name:'metadata.json'}))
  assert(accepts('save_project',{name:'Arpi 02'}))
  assert(accepts('save_project',{}))
  assert(accepts('save_project',{expectedFile:'Working.humanoit'}))
  assert(!accepts('save_project',{name:'copy.humanoit'}))
  assert(!accepts('export',{preset:'game',acceptTerms:true}))
  assert(!accepts('export',{preset:'game',textureSize:999}))
  for(const preset of ['rigged','animation','game'])assert(accepts('export',{preset,textureSize:512}))
})
test('project commands route only through the active editor and suppress unrelated metadata',async t=>{
  const options={signal:new AbortController().signal,progress:()=>{}}
  const ctx={origin:{},s:{engine:'epic'},files:{
    async open({file},signal){assert.equal(signal,options.signal);ctx.origin={file,version:'hash'};return true},
    async saveProject(name,signal){assert.equal(signal,options.signal);if(name)ctx.origin.file=name+'.humanoit'}
  }}
  t.mock.method(projectStore,'list',async()=>Array.from({length:101},(_,i)=>({file:'P'+(100+i)+'.humanoit',version:'private'})))
  const call=(tool,args={})=>run(ctx,'humanoit_'+tool,args,options)
  await assert.rejects(call('save_project'),/new name/)
  await assert.rejects(call('export',{preset:'animation'}),/Build/)
  assert.deepEqual(await call('open_project',{name:'P100.humanoit'}),{file:'P100.humanoit'})
  const save=t.mock.method(ctx.files,'saveProject')
  await assert.rejects(call('save_project',{expectedFile:'Other.humanoit'}),/Nothing was saved/)
  assert.equal(save.mock.callCount(),0)
  assert.deepEqual(await call('save_project',{expectedFile:'P100.humanoit'}),{file:'P100.humanoit'})
  assert.equal(save.mock.callCount(),1)
  assert.deepEqual(await call('save_project'),{file:'P100.humanoit'})
  const list=await call('list_projects')
  assert.equal(list.nextOffset,100)
  assert.equal(list.files.length,100)
  assert.deepEqual(await call('list_projects',{offset:100}),{files:['P200.humanoit'],current:'P100.humanoit',nextOffset:null})
  assert.deepEqual(await call('save_project',{name:'New'}),{file:'New.humanoit'})
  ctx.origin.folderId='other'
  await assert.rejects(call('save_project'),/new name/)
  options.signal=AbortSignal.abort()
  await assert.rejects(call('open_project',{name:'P100.humanoit'}),{name:'AbortError'})
})
