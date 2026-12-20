// Use a fresh browser profile. All edits and serialization checks stay in memory.
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {viewportControls} from './material-mode.mjs'

const cases=[
  ['Realistic','exposure','Exposure offset',0,.75],
  ['Anime','shadow','Shadow strength',50,83],
  ['Clay','roughness','Roughness',72,24,{tint:['Clay color','#316d95']}],
  ['Wireframe','opacity','Line opacity',60,35,{color:['Line color','#e35241'],xray:['Show hidden edges',true]}],
  ['Rig','opacity','Overlay opacity',100,44,{fingers:['Finger joints',false]}]
]
const browser=await chromium.launch({channel:'chrome'})
try{
  const page=await browser.newPage({viewport:{width:1800,height:960},reducedMotion:'reduce'})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
  const url=new URL('editor.html?qa=1&preset=asian&tab=Body&tool=Params&motion=off',process.env.HUMANOIT_URL||'http://127.0.0.1:5848/')
  await page.goto(url.href,{waitUntil:'domcontentloaded',timeout:60000})
  await page.waitForFunction(()=>window.humanoit&&!humanoit.loading&&document.documentElement.dataset.ready==='true',null,{timeout:120000})

  const bar=page.locator('.stage-bottom')
  const {inspector,fill,selectMode,selectFill}=viewportControls(page)
  const idOf=name=>name==='Wireframe'?'wire':name.toLowerCase()
  const button=(root,name)=>root.getByRole('button',{name,exact:true})
  const original=await page.evaluateHandle(()=>{
    const {s,model}=humanoit
    return {shape:JSON.stringify([s.targets,s.detail,s.head,s.pose,s.angles,s.digits]),positions:model.positions.slice(),joints:model.joints.slice()}
  })
  const state=async()=>{
    const result=await page.evaluate(before=>{
      const {s,stage,model,undo,redo,pending}=humanoit
      const {id,settings}=stage.pipeline
      const {material}=stage.figure.mesh,{uniforms}=stage.figure.surface
      const layered=material===stage.figure.surface.material
      // Layered clay expresses tint relative to the studio neutral and
      // scales the authored fabric roughness (0.63) around the UI's 72%.
      const tint=layered?uniforms.studioClayTint.value.clone().multiply(material.color.clone().set('#b8b8b9')):material.color
      const roughness=layered?uniforms.studioClayRoughness.value*.72/.63:material.roughness
      const wire=stage.scene.getObjectByName('Topology guides').material
      const rig=document.querySelector('.ref-active .ref-model:not([hidden]) .rig')??document.querySelector('.canvas-host .rig')
      const live={
        realistic:{light:stage.light.key.intensity},
        anime:{shadow:uniforms.animeShadow.value},
        clay:{layered,roughness,tint:'#'+tint.getHexString()},
        wire:{opacity:wire.opacity,color:'#'+wire.color.getHexString(),xray:!wire.depthTest},
        rig:rig&&{opacity:Number(getComputedStyle(rig).opacity),fingers:!!rig.querySelector('[data-joint=middle_01_l]')}
      }[id]
      const same=key=>before[key].length===model[key].length&&before[key].every((v,i)=>v===model[key][i])
      return {id,settings,live,saved:s.look.pipelineSettings??{},undo:undo.length,redo:redo.length,pending:!!pending,
        unchanged:same('positions')&&same('joints')&&before.shape===JSON.stringify([s.targets,s.detail,s.head,s.pose,s.angles,s.digits])}
    },original)
    assert(result.unchanged,'Preview settings changed the fitted character')
    return result
  }
  const saved={}
  async function select(name){
    if(name==='Realistic'||name==='Anime'){
      await selectMode('Full')
      await selectFill(name)
    }else await selectMode(name)
    assert.equal((await state()).id,idOf(name))
  }
  async function open(name){
    const label=name+' settings',trigger=button(bar,label)
    assert(await trigger.isVisible(),label+' is missing from the viewport')
    await trigger.click()
    const dialog=page.getByRole('dialog',{name:label,exact:true})
    await dialog.waitFor()
    return dialog
  }
  async function close(dialog,action){
    if(action==='Escape')await page.keyboard.press('Escape')
    else await button(dialog,action).click()
    await dialog.waitFor({state:'hidden'})
  }
  for(const [name,key,label,initial,value,extra={}] of cases){
    const id=idOf(name)
    if(id==='clay')await page.getByRole('checkbox',{name:'Show clothing',exact:true}).uncheck()
    await select(name)
    const before=await state()
    assert.deepEqual(before.saved,saved)
    assert.equal(before.settings[key],initial)
    const changes={[key]:value}
    for(const [field,[,v]] of Object.entries(extra))changes[field]=v
    async function preview(dialog){
      if(id==='anime'){
        assert(await dialog.getByRole('slider',{name:'Face shading',exact:true}).isDisabled())
        assert(await dialog.getByText(/Enable Anime face rig/).isVisible())
      }
      const range=dialog.getByRole('slider',{name:label,exact:true})
      assert.equal(Number(await range.inputValue()),initial)
      await range.fill(String(value))
      for(const [, [text,v]] of Object.entries(extra)){
        const field=dialog.getByLabel(text,{exact:true})
        if(typeof v==='boolean')await field.setChecked(v)
        else await field.fill(v)
      }
      const current=await state()
      assert.deepEqual(current.settings,{...before.settings,...changes},name+' did not preview the draft')
      assert.equal(current.undo,before.undo)
      assert.equal(current.redo,before.redo)
      assert.deepEqual(current.saved,saved)
      if(id==='realistic')assert(current.live.light>before.live.light)
      else for(const [k,v] of Object.entries(changes)){
        if(typeof v==='number')assert(Math.abs(current.live[k]-v/100)<1e-6,name+' did not update '+k+' '+JSON.stringify(current.live))
        else assert.equal(current.live[k],v)
      }
      return current
    }
    for(const action of ['Cancel','Escape']){
      const dialog=await open(name)
      await preview(dialog)
      await close(dialog,action)
      assert.deepEqual(await state(),before,name+' did not revert on '+action)
    }
    const dialog=await open(name)
    const draft=await preview(dialog)
    await close(dialog,'Apply')
    saved[id]=changes
    const committed=await state()
    assert.deepEqual(committed,{...draft,saved,undo:before.undo+1,redo:0,pending:false},name+' did not commit one edit')
    await page.evaluate(()=>humanoit.travel(-1))
    assert.deepEqual(await state(),{...before,redo:1})
    await page.evaluate(()=>humanoit.travel(1))
    assert.deepEqual(await state(),committed)
    const reset=await open(name)
    await button(reset,'Reset').click()
    const defaults=await state()
    assert.deepEqual(defaults.settings,before.settings)
    assert.deepEqual(defaults.live,before.live)
    await close(reset,'Cancel')
    assert.deepEqual(await state(),committed)
    if(id==='clay'){
      assert.equal(committed.live.layered,false)
      const outfit=page.getByRole('checkbox',{name:'Show clothing',exact:true})
      await outfit.check()
      const layered=await state()
      assert(layered.live.layered)
      assert(Math.abs(layered.live.roughness-value/100)<1e-6)
      assert.equal(layered.live.tint,changes.tint)
      const clay=await open(name)
      await clay.getByRole('slider',{name:label,exact:true}).fill('81')
      await clay.getByLabel('Clay color',{exact:true}).fill('#578bfc')
      const next=await state()
      assert(Math.abs(next.live.roughness-.81)<1e-6)
      assert.equal(next.live.tint,'#578bfc')
      await close(clay,'Cancel')
      assert.deepEqual(await state(),layered)
      await outfit.uncheck()
    }
  }
  const roundtrip=await page.evaluate(async()=>{
    const {normalizeProject}=await import('/src/app/storage.js')
    return normalizeProject(JSON.parse(JSON.stringify(humanoit.snapshot())),humanoit.library).look.pipelineSettings
  })
  assert.deepEqual(roundtrip,saved)

  // Changing the saved Full renderer in the inspector leaves Rig active.
  // Scene edits lighting, and never owns a second renderer picker.
  await page.evaluate(()=>humanoit.switchTab('Style',true,'Scene'))
  await button(page,'Viewport settings').click()
  assert.equal(await page.locator('.pipeline-picker').count(),1)
  assert.equal(await page.getByLabel('Fill render pipeline',{exact:true}).count(),1)
  await selectFill('Realistic')
  assert.equal((await state()).id,'rig')
  assert(await button(bar,'Rig settings').isVisible())
  assert(await button(inspector,'Realistic settings').isDisabled())
  await selectMode('Full')
  for(const name of ['Realistic','Anime']){
    await selectFill(name)
    const current=await state()
    assert.equal(current.id,idOf(name))
    assert.deepEqual(current.saved,saved)
    assert(await button(bar,name+' settings').isVisible())
    assert.equal(await fill.inputValue(),idOf(name))
    await button(inspector,name+' settings').click()
    await close(page.getByRole('dialog',{name:name+' settings',exact:true}),'Apply')
    assert.deepEqual(await state(),current,'Applying an unchanged draft should not create history')
  }
  await selectMode('Clay')
  await page.evaluate(()=>humanoit.switchTab('Body',true,'Params'))
  for(const references of [false,true]){
    if(references)await button(bar,'References').click()
    for(const width of [1440,1024,390,320]){
      await page.setViewportSize({width,height:width<500?640:900})
      assert(await bar.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'Toolbar overflow at '+width)
      assert(await button(bar,'Clay settings').isVisible())
    }
  }
  for(const [name,key,label,initial,value] of cases){
    await select(name)
    const dialog=await open(name)
    const box=await dialog.boundingBox()
    assert(box.x>=-1&&box.x+box.width<=321,name+' dialog exceeds the narrow viewport')
    const range=dialog.getByRole('slider',{name:label,exact:true})
    assert.equal(Number(await range.inputValue()),value)
    await button(dialog,'Reset').click()
    assert.equal(Number(await range.inputValue()),initial)
    await close(dialog,'Apply')
    delete saved[idOf(name)]
    assert.deepEqual((await state()).saved,saved,'Reset erased another mode or kept explicit defaults')
    assert(await page.locator('.ref-grid').isVisible())
  }
  assert.deepEqual(errors,[])
  console.log('All five pipeline dialogs passed live preview, cancel, undo, persistence, reset and narrow references')
}finally{await browser.close()}
