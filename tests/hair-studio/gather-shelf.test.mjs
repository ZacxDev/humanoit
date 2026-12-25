import {test} from 'node:test'
import assert from 'node:assert/strict'
import {register} from 'node:module'
import {installDom} from '../app/fixtures/fake-dom.mjs'
register('../app/fixtures/vite-url-loader.mjs',import.meta.url)
const doc=installDom()
const {gatherShelf}=await import('../../src/hair-studio/gather-shelf.js')
const delay=ms=>new Promise(r=>setTimeout(r,ms))
async function setup(){
  const saved=[],ctrl=new AbortController()
  const ctx={s:{look:{hairColor:'#442211'},attachments:{}},undo:[],
    task:(_,run)=>run(),snapshot(){return structuredClone(this.s)},focus(){},
    replace(next){saved.push(next)}}
  const shelf=gatherShelf(ctx,ctrl.signal,{
    preview:(c,e)=>e.name,
    store:async(entry,p)=>({...entry,item:{id:'x'},groom:{...entry.groom,gather:{...p,asset:'1'.repeat(64)}}})
  })
  shelf.isConnected=true
  doc.body.append(shelf)
  const button=name=>[...shelf.walk()].find(e=>e.tagName==='BUTTON'&&e.textContent===name)
  const open=button('Gathered styles')
  const ready=async()=>{
    open.click()
    for(let i=0;i<200&&shelf.querySelector('[data-gather=twins]').disabled;i++)await delay(5)
  }
  return {ctx,saved,ctrl,shelf,button,ready,open}
}
test('no automatic change, stale controls and owner changes cannot apply an old style',async()=>{
  const {ctx,ctrl,shelf,button,saved,ready}=await setup()
  const initial=structuredClone(ctx.s)
  await ready()
  button('Low pigtails').click()
  const slider=[...shelf.walk()].find(e=>e.getAttribute('aria-label')==='Part')
  slider.value=16;slider.oninput()
  assert.equal(button('Apply').disabled,true)
  button('Low ponytail').click()
  await delay(250)
  assert.equal(button('Low ponytail').getAttribute('aria-pressed'),'true')
  assert.deepEqual(ctx.s,initial)
  assert.equal(saved.length,0)
  await button('Apply').onclick()
  assert.equal(saved[0].look.groom.gather.id,'low')
  ctx.undo=[]
  await button('Apply').onclick()
  assert.equal(saved.length,1)
  ctrl.abort()
})
test('cancel during generation leaves the project alone and reopening starts clean',async()=>{
  const {ctx,shelf,button,ctrl,saved,open,ready}=await setup()
  const initial=structuredClone(ctx.s)
  open.click()
  button('Cancel').click()
  await delay(20)
  assert.equal(shelf.querySelector('[data-gather=low]'),null)
  await ready()
  button('Low pigtails').click()
  button('Cancel').click()
  assert.deepEqual(ctx.s,initial)
  assert.equal(saved.length,0)
  ctrl.abort()
})

test('reopening a saved gather restores the displayed controls, another wig opens defaults',async()=>{
  const {ctx,ready,button,shelf,ctrl}=await setup()
  const id='c'.repeat(64)
  ctx.s.look.groom={gather:{asset:id,version:1,id:'twins',part:15,drop:68,spacing:95,length:346,fringe:-1}}
  ctx.s.attachments.groom={id}
  const values=()=>['Part','Tie drop','Tie spacing','Length','Fringe'].map(label=>
    Number([...shelf.walk()].find(el=>el.getAttribute('aria-label')===label).value))
  await ready()
  button('Low pigtails').click()
  assert.deepEqual(values(),[15,68,95,346,-1])
  button('Cancel').click()
  ctx.s.attachments.groom.id='d'.repeat(64)
  await ready()
  button('Low pigtails').click()
  assert.deepEqual(values(),[-6,78,87,310,0])
  ctrl.abort()
})

test('opening a project with a retired gather keeps the same strand attachment and edits',async()=>{
  const {normalizeProject}=await import('../../src/app/storage.js')
  const {project}=await import('../../src/app/models.js')
  const {createGather,settingsFor}=await import('../../src/hair-studio/gathers.js')
  const state=project('neutral')
  const settings=settingsFor('twins'),asset='c'.repeat(64)
  const {groom}=createGather(settings,'#442211')
  Object.assign(state.look,{hair:'studio',groom})
  state.attachments.groom={name:'Saved style',id:asset}
  for(const change of [{id:'plaits'},{version:2}]){
    groom.gather={...settings,asset,...change}
    const restored=normalizeProject(state)
    assert.equal(restored.look.groom.gather,undefined)
    assert.deepEqual(restored.look.groom.edits,groom.edits)
    assert.deepEqual(restored.attachments.groom,state.attachments.groom)
  }
})
