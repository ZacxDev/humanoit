import {test} from 'node:test'
import assert from 'node:assert/strict'
import {previewKey} from '../../src/motion/preview-store.js'

test('saved loop fingerprints ignore property order and react to changes in fit, motion, cloth or hair',async()=>{
  const input={body:{engine:'epic',triangles:new Uint32Array([0,1,2])},
    model:{restPositions:new Float32Array(9),head:{anchor:new Float32Array(9)}},
    state:{dynamics:{legs:40,arms:20}},items:[{id:'skirt',pattern:{spacing:27}}],
    groom:{settings:{hold:40},src:new Float32Array(72)},template:'standard'}
  const before=await previewKey(input,{travel:1})
  const same=structuredClone(input)
  same.state.dynamics={arms:20,legs:40}
  assert.equal(before,await previewKey(same,{travel:1}))
  assert.notEqual(before,await previewKey(same,{travel:.72}))
  for(const change of [
    a=>a.model.restPositions[1]=.002,a=>a.model.head.anchor[0]=.01,
    a=>a.state.dynamics.legs++,a=>a.items[0].pattern.spacing++,
    a=>a.groom.src[3]=.1,a=>a.groom.settings.hold++
  ]){
    const next=structuredClone(input)
    change(next)
    assert.notEqual(before,await previewKey(next,{travel:1}))
  }
})

test('changing the ribbon generator invalidates cached motion with identical outfit settings',async t=>{
  const {previewVersion}=await import('../../services/preview-version.mjs')
  const {mkdtemp,copyFile,mkdir,rm,readFile,writeFile}=await import('node:fs/promises')
  const {resolve,dirname,relative,join}=await import('node:path')
  const {tmpdir}=await import('node:os')
  // Change a copy, never the file served to the running editor.
  const root=await mkdtemp(join(tmpdir(),'forma-preview-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const watched=[]
  const before=await previewVersion(process.cwd(),path=>watched.push(path))
  // Missing optional pack files break Vite import analysis if watched.
  const {access}=await import('node:fs/promises')
  await Promise.all(watched.map(file=>access(file)))
  const bow='src/clothing/fitted-bow.js'
  assert.ok(watched.includes(resolve(bow)))
  assert.ok(watched.includes(resolve('src/motion/retarget-data.js')))
  assert.ok(watched.includes(resolve('src/motion/clip.js')))
  for(const file of watched){
    // Private assets stay in place for both builds. Copy only local sources.
    const local=relative(process.cwd(),file)
    if(local.startsWith('..'))continue
    const target=join(root,local)
    await mkdir(dirname(target),{recursive:true})
    await copyFile(file,target)
  }
  const input={body:{engine:'epic'},model:{head:{}},state:{},items:[{type:'ribbon'}],bakeVersion:before}
  const key=await previewKey(input,{})
  assert.equal(key,await previewKey({...input,rebuild:true},{}),'manual rebuild must replace the same entry')
  const version=()=>previewVersion(root,()=>{})
  assert.equal(before,await version())
  const path=join(root,bow)
  const source=await readFile(path,'utf8')
  await writeFile(path,source.replace('const x=long?', 'const x=long?1+'))
  input.bakeVersion=await version()
  assert.notEqual(before,input.bakeVersion)
  assert.notEqual(key,await previewKey(input,{}))
})
