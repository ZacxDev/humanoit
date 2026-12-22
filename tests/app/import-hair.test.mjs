import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {strToU8,zipSync} from 'fflate'
import {settings} from '../../src/hair-studio/curves.js'

const hooks=registerHooks({load(url,ctx,next){
  if(url.endsWith('.css'))return {format:'module',source:'',shortCircuit:true}
  return next(url,ctx)
}})
const {bindDialogs}=await import('../../src/app/dialogs.js')
hooks.deregister()

const recipe={version:1,groom:settings('waves'),color:'#502e27'}
const file=new File([zipSync({'style.json':strToU8(JSON.stringify(recipe))})],'Beach.HaIr')

function editor(t){
  const tasks=[],notices=[],routes=[],inputs=[]
  const ctx={
    s:{engine:'epic',name:'Unsaved character',look:{hair:'none'},attachments:{other:'kept'}},
    saveId:'current',snapshot:()=>structuredClone(ctx.s),notify:msg=>notices.push(msg),
    task(label,run){
      assert.ok(!ctx.loading,'nested editor task')
      ctx.loading=true
      const task=run().finally(()=>{ctx.loading=false})
      tasks.push(task)
      return task
    },
    replace:async(s,options)=>{
      assert.deepEqual(options,{fit:false,id:'current'})
      ctx.s=s
    },
    focus:area=>assert.equal(area,'head')
  }
  const document=Object.assign(new EventTarget(),{querySelector:()=>null,createElement:tag=>{
    assert.equal(tag,'input')
    return {append(){},setAttribute(key,value){this[key]=value},click(){inputs.push(this)}}
  }})
  for(const [key,value] of Object.entries({window:new EventTarget(),document})){
    const old=Object.getOwnPropertyDescriptor(globalThis,key)
    Object.defineProperty(globalThis,key,{value,configurable:true})
    t.after(()=>old?Object.defineProperty(globalThis,key,old):delete globalThis[key])
  }
  bindDialogs(ctx)
  for(const key of ['customMesh','chooseGarment','conformMesh','importDocument'])
    ctx[key]=file=>routes.push([key,file.name])
  return {ctx,tasks,notices,routes,inputs}
}

test('Import file accepts an editable hairstyle and applies it to the current character',async t=>{
  const {ctx,inputs,tasks,routes}=editor(t)
  const original=ctx.s
  const pending=ctx.importAny()
  assert.ok(inputs[0].accept.split(',').includes('.hair'))
  inputs[0].files=[file]
  inputs[0].onchange()
  await pending
  assert.equal(tasks.length,1)
  assert.equal(original.look.hair,'none')
  assert.equal(ctx.s.name,original.name)
  assert.deepEqual(ctx.s.attachments,original.attachments)
  assert.equal(ctx.s.look.groom.title,'Beach')
  assert.equal(ctx.s.look.hairColor,recipe.color)
  assert.deepEqual(routes,[])
})

test('a dropped .hair uses the same loader while a modal keeps control of its files',async t=>{
  const {ctx,tasks,routes}=editor(t)
  ctx.events()
  const drop=()=>window.dispatchEvent(Object.assign(new Event('drop',{cancelable:true}),{dataTransfer:{files:[file]}}))
  document.querySelector=()=>({})
  drop()
  assert.equal(tasks.length,0)
  document.querySelector=()=>null
  ctx.closeWizard=()=>{}
  drop()
  assert.equal(tasks.length,0)
  delete ctx.closeWizard
  drop()
  await Promise.all(tasks)
  assert.equal(tasks.length,1)
  assert.equal(ctx.s.look.groom.cut,'waves')
  assert.deepEqual(routes,[])
})

test('hair imports preserve active previews and never read into an unsupported or switched character',async t=>{
  const {ctx,inputs,tasks,notices}=editor(t)
  const untouched={name:'Test.hair',size:50,arrayBuffer(){assert.fail('read the style')}}
  ctx.loading=true
  await ctx.importAny(untouched)
  ctx.loading=false
  document.querySelector=()=>({})
  await ctx.importAny(untouched)
  assert.match(notices.pop(),/Open a character/)
  document.querySelector=()=>null
  ctx.hairPreview={state:ctx.s}
  await ctx.importAny(untouched)
  assert.match(notices.pop(),/hairstyle preview/)
  ctx.hairPreview=null
  ctx.s.engine='momentum'
  await ctx.importAny(untouched)
  assert.match(notices.pop(),/MetaHuman/)
  ctx.s.engine='epic'
  await ctx.importAny({...untouched,size:130000001})
  assert.match(notices.pop(),/130 MB/)
  const pending=ctx.importAny()
  ctx.s=structuredClone(ctx.s)
  inputs[0].files=[untouched]
  inputs[0].onchange()
  await pending
  assert.equal(tasks.length,0)
})

test('an invalid style cannot replace unsaved edits or their existing wig',async t=>{
  const {ctx}=editor(t)
  ctx.s.look={hair:'studio',groom:{title:'Edited hair',width:129}}
  ctx.s.attachments.groom={id:'original'}
  const original=structuredClone(ctx.s)
  const bytes=zipSync({'style.json':strToU8(JSON.stringify({...recipe,color:'invalid'}))})
  await assert.rejects(ctx.importAny(new File([bytes],'Invalid.hair')),/Invalid hairstyle/)
  assert.deepEqual(ctx.s,original)
})

test('the same picker still dispatches projects, meshes and garments and supports cancellation',async t=>{
  const {ctx,inputs,routes}=editor(t)
  const pending=ctx.importAny()
  inputs[0].oncancel()
  await pending
  for(const [name,size] of [['Test.humanoit',42],['Wig.OBJ',32],['Dress.glb',40],['Body.GLB',129e6]])
    await ctx.importAny({name,size})
  assert.deepEqual(routes,[['importDocument','Test.humanoit'],['conformMesh','Wig.OBJ'],['chooseGarment','Dress.glb'],['customMesh','Body.GLB']])
})
