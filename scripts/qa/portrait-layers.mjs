// The source portrait is rendered on demand in a disposable editor.
// Requires the local Creator and face landmark packages.
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {isolate,loopbackOrigin} from '../fit/drawing.mjs'

const origin=loopbackOrigin(process.env.HUMANOIT_URL)
const browser=await chromium.launch({channel:'chrome'})
try{
  const page=await browser.newPage({viewport:{width:1440,height:900},serviceWorkers:'block'})
  const errors=await isolate(page,origin)
  page.setDefaultTimeout(60000)
  await page.goto(origin+'/editor?qa=1&motion=off&tab=Face&tool=Precision&precision=Reference&focus=head&preset=asian')
  await page.waitForFunction(()=>window.humanoit?.model&&!humanoit.loading&&document.documentElement.dataset.ready==='true')
  await page.evaluate(async()=>{
    const ctx=humanoit
    const {saveAsset}=await import('/src/app/storage.js')
    const {run}=await import('/src/automation/controls.js')
    const {facePlacement}=await import('/src/app/reference-data.js')
    const {lashSettings}=await import('/src/portrait/head-properties.js')
    const {defaultEyes}=await import('/src/portrait/creator-eyes.js')
    const {checkedMakeup}=await import('/src/portrait/makeup.js')
    const {prepareMakeup}=await import('/src/portrait/makeup-material.js')
    Object.assign(ctx.s.look,{shade:'studio',hair:'none',lightAngle:32,keyPower:120})
    ctx.draw()
    ctx.view.focus('head','front',false)
    const {image}=run(ctx,'humanoit_capture',{angle:'current',width:768,height:768},
      {signal:new AbortController().signal,progress(){}})
    const bytes=Uint8Array.from(atob(image.data),c=>c.charCodeAt(0)).buffer
    const makeup=checkedMakeup({Eyes:{Type:'CatEye',Opacity:.25}})
    await prepareMakeup(makeup)
    Object.assign(ctx.s.look,{skinSource:'studio',skin:'#754433',eyeSource:'creator',
      lightAngle:-10,keyPower:85,creatorMakeup:makeup,lipColor:'#a04f50',
      creatorEyes:defaultEyes,creatorLashes:lashSettings({bEnableGrooms:false}),
      eyeSides:{right:{eyeRing:32},left:{eyeRing:18}}})
    ctx.draw()
    ctx.s.attachments.faceReferenceFront=await saveAsset(bytes,'synthetic.png',facePlacement())
    await ctx.dom.references.showFaces('Front')
  })
  await page.waitForFunction(()=>humanoit.dom.references.facePair('Front').layer.querySelector('img').naturalWidth)
  const fit=await page.evaluate(()=>humanoit.dom.references.runFit(null,'photo'))
  assert.equal(fit?.views[0].angle,'Front','Check face model installation')
  const layer=page.getByLabel('Appearance layers',{exact:true})
  const state=()=>page.evaluate(async()=>{
    const {look,head}=humanoit.s
    const keep=Object.fromEntries(Object.entries(look).filter(([k])=>/^(eye|creator|lip)/i.test(k)))
    const materials=Object.entries(look).filter(([k])=>/^(skin|faceMap)/.test(k)).sort(([a],[b])=>a.localeCompare(b))
    const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(materials)))
    return {keep,head,skin:look.skin,hash:Array.from(new Uint8Array(hash)),undo:humanoit.undo.length}
  })
  const run=async(mode,label)=>{
    await layer.selectOption({label})
    assert.equal(await layer.inputValue(),mode)
    const result=await page.evaluate(()=>humanoit.dom.references.runAppearance())
    const info=mode==='lighting'?result?.layers.light:result?.layers.skin
    assert.equal(info?.changed,1,info?.reason)
    assert.ok(info.end<info.start)
    console.log(mode,info.start,info.end)
  }
  const start=await state()
  await run('complexion','Skin only')
  const skin=await state()
  assert.equal(skin.undo,start.undo+1)
  assert.notEqual(skin.skin,start.skin)
  assert.deepEqual(skin.keep,start.keep)
  assert.deepEqual(skin.head,start.head)
  await run('lighting','Light only')
  assert.deepEqual(await state(),{...skin,undo:skin.undo+1})
  await page.keyboard.press('ControlOrMeta+z')
  await page.waitForFunction(n=>!humanoit.loading&&humanoit.undo.length===n,skin.undo)
  assert.deepEqual(await state(),skin)
  await page.keyboard.press('ControlOrMeta+z')
  await page.waitForFunction(n=>!humanoit.loading&&humanoit.undo.length===n,start.undo)
  assert.deepEqual(await state(),start)
  await run('skin','Skin + eyes')
  const both=await state()
  assert.equal(both.keep.creatorLashes.bEnableGrooms,true)
  assert.equal(both.keep.eyeSource,'studio')
  assert.deepEqual(errors,[])
  console.log('Appearance layers and undo passed')
}finally{await browser.close()}
