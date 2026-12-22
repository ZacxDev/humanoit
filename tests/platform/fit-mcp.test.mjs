import assert from 'node:assert/strict'
import test from 'node:test'
import {commands} from '../../src/automation/fit-protocol.js'
import {runEditorCommand} from '../../src/automation/editor.js'

test('MCP fit validates a single scan filename and bounded registration options',()=>{
  const input=commands.humanoit_fit_mesh.inputSchema
  const file='Test mesh.obj'
  for(const args of [{file},{file:'test.GLB',axis:'y',heightCm:178},{file,axis:'z',units:'mm',turn:270,variant:'body',fitFace:false}])
    assert.deepEqual(input.parse(args),args)
  for(const args of [{},{file:'../scan.obj'},{file:'https://untrusted/mesh.glb'},{file:'data.humanoit'},
    {file,apply:true},{file,variants:[]},{file,axis:'x'},{file,units:'in'},{file,heightCm:390},{file,turn:45}])
    assert.equal(input.safeParse(args).success,false)
  const apply=commands.humanoit_apply_fit.inputSchema
  assert.equal(apply.safeParse({fitId:crypto.randomUUID()}).success,true)
  assert.equal(apply.safeParse({fitId:file}).success,false)
})

test('mesh preview and apply both require editor control and project file access',async t=>{
  const old=globalThis.document
  globalThis.document={querySelector:()=>null}
  t.after(()=>{if(old)globalThis.document=old;else delete globalThis.document})
  const ctx={s:{engine:'epic',rig:{}}}
  for(const [command,args] of [['humanoit_fit_mesh',{file:'mesh.obj'}],['humanoit_apply_fit',{fitId:crypto.randomUUID()}]]){
    assert.throws(()=>runEditorCommand(ctx,'inspect',command,args,{files:true}),/Inspect only/)
    assert.throws(()=>runEditorCommand(ctx,'control',command,args),/project files/)
    await assert.rejects(runEditorCommand(ctx,'control',command,args,{files:true}),/Remove the animation rig/)
  }
})

test('MCP accepts only bounded inline 3D keypoints from the active scan layout',async()=>{
  const {availablePins,readPins}=await import('../../src/conform/scan-pins.js')
  const template=[{index:1,name:'A',region:'body'},{index:2,name:'B',region:'body'},{index:3,name:'C',region:'head'}]
  const {inputSchema}=commands.humanoit_fit_mesh
  const file='example.glb',position=[-11,72,4]
  const saved={unit:'cm',keypoints:[{index:1,position},{index:2,position:[9,8,7]}]}
  const keypoints=[{name:'A',position},saved.keypoints[1]]
  const body=availablePins(template,'body')
  assert.throws(()=>readPins({...saved,unit:'mm'},body),/centimetres/)
  assert.deepEqual(readPins(saved.keypoints,body),saved.keypoints)
  assert.deepEqual(readPins(inputSchema.parse({file,variant:'body',keypoints}).keypoints,body),
    readPins(JSON.stringify(saved),body))
  assert.deepEqual(availablePins(template,'head'),[template[2]])
  assert.deepEqual(availablePins(template,'body',true),template)
  const head=[{index:3,position}]
  assert.deepEqual(readPins(head,availablePins(template,'combined')),head)
  for(const invalid of [head,[{name:'X',position}],[{index:1,position},{name:'A',position}]])
    assert.throws(()=>readPins(invalid,body),/Unknown or repeated/)
  for(const invalid of ['points.json',saved,[],new Array(103).fill(keypoints[0]),[{name:'../x',position}],
    [{name:'A',position,index:1}],[{index:1,position,file}],[{index:54412,position}],[{index:-1,position}],
    [{index:1,position:[0,1]}],[{index:1,position:[1,2,Infinity]}],[{index:1,position:[100001,0,0]}]])
    assert.equal(inputSchema.safeParse({file,keypoints:invalid}).success,false)
})
