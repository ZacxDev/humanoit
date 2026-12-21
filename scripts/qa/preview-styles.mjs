// Exercise both viewport layouts against a fresh preset, without opening a project.
import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import {viewportControls} from './material-mode.mjs'

const browser=await chromium.launch({channel:'chrome'})
try{
  const page=await browser.newPage({viewport:{width:1800,height:900},reducedMotion:'reduce'})
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  page.on('console',message=>{if(message.type()==='error')errors.push(message.text())})
  const url=new URL('editor.html?qa=1&preset=asian&tab=Body&tool=Params',process.env.HUMANOIT_URL||'http://127.0.0.1:5848/')
  await page.goto(url.href,{waitUntil:'domcontentloaded',timeout:60000})
  await page.waitForFunction(()=>window.humanoit&&!humanoit.loading&&document.documentElement.dataset.ready==='true',null,{timeout:120000})

  const {modes,picker,inspector,fill,selectMode,selectFill}=viewportControls(page)
  const ids={Full:'studio',Clay:'clay',Wireframe:'wire',Rig:'rig'}
  const names=Object.keys(ids)
  const face=inspector.getByLabel('Anime face rig',{exact:true})
  const baseline=await page.evaluateHandle(()=>{
    const {model,s}=humanoit
    return {positions:model.positions.slice(),settings:JSON.stringify([s.pose,s.angles,s.digits,s.targets,s.detail,s.head])}
  })
  const check=async(name,style='Anime')=>{
    assert.deepEqual(await modes.locator('button[aria-pressed=true]').allTextContents(),[name])
    assert.equal(await modes.locator('select').inputValue(),ids[name])
    const actual=await page.evaluate(before=>{
      const {model,s,stage}=humanoit
      return [s.look.shade,s.look.renderStyle,s.look.animeFace,stage.pipeline.id,stage.figure.surface.uniforms.animePreview.value,
        stage.figure.animeFaceActive,before.settings===JSON.stringify([s.pose,s.angles,s.digits,s.targets,s.detail,s.head]),
        before.positions.length===model.positions.length&&before.positions.every((p,i)=>p===model.positions[i])]
    },baseline)
    const active=name==='Full'?style.toLowerCase():ids[name]
    assert.deepEqual(actual,[ids[name],style.toLowerCase(),true,active,active==='anime',active==='anime',true,true])
    if(await fill.isVisible()){
      assert.equal(await fill.inputValue(),style.toLowerCase())
      assert.equal(await face.isVisible(),style==='Anime')
      assert.equal(await inspector.getByRole('button',{name:style+' settings',exact:true}).isEnabled(),name==='Full')
    }
  }
  assert.deepEqual(await modes.getByRole('button').allTextContents(),names)
  assert.equal(await page.getByRole('group',{name:'Character style'}).count(),0)
  assert.equal(await page.getByLabel('Anime face rig',{exact:true}).count(),0)
  assert.equal(await page.locator('.pipeline-picker').count(),0)
  await page.getByRole('button',{name:'Viewport settings',exact:true}).click()
  assert(await inspector.getByRole('heading',{name:'Advanced',exact:true}).isVisible())
  assert.deepEqual(await fill.locator('option').allTextContents(),['Realistic','Anime'])
  assert.equal(await fill.inputValue(),'realistic')
  assert(!await face.isVisible())
  await selectFill('Anime')
  await face.check()
  await check('Full')
  assert.equal(await page.getByLabel('Anime face rig',{exact:true}).count(),1)
  assert.equal(await page.getByRole('button',{name:/^(Realistic|Anime)$/}).count(),0)
  await inspector.getByRole('button',{name:'Anime settings',exact:true}).click()
  const dialog=page.getByRole('dialog',{name:'Anime settings',exact:true})
  assert(await dialog.getByRole('slider',{name:'Face shading',exact:true}).isEnabled())
  await dialog.getByRole('button',{name:'Cancel',exact:true}).click()
  for(const name of ['Clay','Wireframe','Rig','Full','Wireframe']){
    await selectMode(name)
    await check(name)
  }
  await selectFill('Realistic')
  await check('Wireframe','Realistic')
  await selectMode('Full')
  await check('Full','Realistic')
  await selectFill('Anime')
  await check('Full')
  await page.evaluate(()=>humanoit.travel(-1))
  await check('Full','Realistic')
  await page.evaluate(()=>humanoit.travel(1))
  await check('Full')

  // The comparison shares lighting and mode, but keeps its own face rig.
  await page.evaluate(()=>humanoit.compare('asian'))
  for(const style of ['Realistic','Anime']){
    await selectFill(style)
    await check('Full',style)
    assert.deepEqual(await page.evaluate(()=>{
      const {figure,look}=humanoit.stage.reference
      return [look.renderStyle,figure.surface.uniforms.animePreview.value,figure.animeFaceActive]
    }),[style.toLowerCase(),style==='Anime',false])
  }
  await page.evaluate(()=>humanoit.compare(null))
  for(const width of [1440,1280,1024,390,320]){
    await page.setViewportSize({width,height:900})
    assert(await page.locator('.stage-bottom').evaluate(bar=>bar.scrollWidth<=bar.clientWidth+1))
    if(await picker.isVisible())assert.equal(await picker.inputValue(),'studio')
    else assert.deepEqual(await modes.getByRole('button').allTextContents(),names)
  }
  assert.deepEqual(await picker.locator('option').allTextContents(),names)
  await selectMode('Wireframe')
  await check('Wireframe')
  await page.getByRole('button',{name:'References',exact:true}).click()
  await selectMode('Full')
  await check('Full')
  assert.deepEqual(errors,[])
  console.log('Viewport modes, fill renderers, face rig, shader state, comparison, undo, narrow layout and references passed')
}finally{await browser.close()}
