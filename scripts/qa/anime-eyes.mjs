// Isolated profile and built-in character. No project writes or captures.
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {viewportControls} from './material-mode.mjs'

const browser=await chromium.launch({channel:'chrome'})
try{
  const page=await browser.newPage({viewport:{width:1650,height:960},reducedMotion:'reduce'})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
  const url=new URL('editor.html?qa=1&preset=anime&tab=Eyes&tool=Iris&motion=off',process.env.HUMANOIT_URL||'http://127.0.0.1:5848/')
  await page.goto(url.href,{waitUntil:'domcontentloaded'})
  await page.waitForFunction(()=>window.humanoit?.model&&!humanoit.loading&&document.documentElement.dataset.ready==='true',null,{timeout:120000})
  const {selectMode,selectFill}=viewportControls(page)
  const panel=page.locator('.creator-eye-panel')
  const native=panel.getByRole('button',{name:'Show native face',exact:true})
  const tool=name=>page.getByRole('group',{name:'Eyes tools'}).getByRole('button',{name,exact:true}).click()
  const controls=()=>panel.locator('.param[data-control]').evaluateAll(rows=>rows.map(r=>r.dataset.control))
  const state=()=>page.evaluate(()=>JSON.stringify([humanoit.s.head,humanoit.s.look]))
  const active=()=>page.evaluate(()=>humanoit.stage.figure.animeFaceActive)
  const start=await state()
  assert.equal(await active(),true)
  for(const name of ['Iris','Optics','Shape','Presets','Motion']){
    await tool(name)
    assert.ok(await native.isVisible(),name)
  }
  // Ask the real channel mapping which native sliders can drive this rig.
  const supported=await page.evaluate(async()=>{
    const {expressionMap}=await import('/src/head/rig.js')
    const {animeChannels}=await import('/src/portrait/anime.js')
    const {rawControls,expressions}=humanoit.body.head
    const raw=expressionMap({raw:rawControls})
    return expressions.filter(c=>c.group==='Eyes').filter(({id})=>{
      const channels=animeChannels(rawControls,raw({expression:{[id]:.8}}))
      return Object.values(channels).some(value=>value!==0)
    }).map(c=>c.id)
  })
  assert.deepEqual(await controls(),supported)
  await native.click()
  assert.equal(await active(),false)
  assert.equal(await page.evaluate(()=>humanoit.stage.pipeline.id),'anime')
  const all=await controls()
  for(const id of [...supported,'widen','lidRelax','lidRaise','cheekRaise'])assert.ok(all.includes(id),id)
  assert.ok(await native.isHidden())
  await page.evaluate(()=>humanoit.travel(-1))
  assert.equal(await state(),start)
  assert.deepEqual(await controls(),supported)
  await selectMode('Clay')
  assert.deepEqual(await controls(),all)
  await selectMode('Full')
  assert.deepEqual(await controls(),supported)
  await selectFill('Realistic')
  assert.deepEqual(await controls(),all)
  await selectFill('Anime')
  assert.deepEqual(await controls(),supported)
  assert.equal(await state(),start)
  assert.equal(await active(),true)
  assert.deepEqual(errors,[])
  console.log('Illustrated eye controls, native preview, undo and mode changes passed')
}finally{await browser.close()}
