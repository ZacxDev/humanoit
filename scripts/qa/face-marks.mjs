// Run on a local dev editor with the Creator pack. Synthetic triangle only.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {chromium} from 'playwright-core'
import {anchors} from '../../src/precision/solve/surface.js'
import {loopbackOrigin} from '../fit/drawing.mjs'

const origin=loopbackOrigin(process.env.HUMANOIT_URL)
const browser=await chromium.launch({channel:'chrome'})
try{
  const page=await browser.newPage({viewport:{width:1440,height:900}})
  await page.goto(origin+'/editor?qa=1&preset=asian&motion=off')
  await page.waitForFunction(()=>window.humanoit?.model&&!humanoit.loading)
  const obj='v -1 -1 0\nv 1 -1 0\nv 0 1 0\nf 1 2 3\n'
  await page.evaluate(async obj=>{
    const {fitDialog}=await import('/src/precision/solve/panel.js')
    const {referenceFitDocument}=await import('/src/app/precision-reference.js')
    fitDialog(new File([obj],'sample.obj'),referenceFitDocument(humanoit),false,()=>{})
  },obj)
  const dialog=page.locator('.shape-fit'),button=name=>dialog.getByRole('button',{name,exact:true})
  const canvas=dialog.getByLabel('Mark facial landmarks on the mesh')
  const status=text=>dialog.locator('.fit-status').filter({hasText:text}).waitFor()
  const load=async data=>{
    const pick=page.waitForEvent('filechooser')
    await button('Load marks').click()
    await (await pick).setFiles({name:'marks.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))})
  }
  const sha256=createHash('sha256').update(obj).digest('hex')
  const marks=Object.fromEntries(anchors.map(([id],i)=>[id,[100+80*i,170]]))
  await status('Mark 1')
  const rect=await canvas.boundingBox()
  const move=(x,y)=>page.mouse.move(rect.x+x*rect.width/900,rect.y+y*rect.height/900)
  await move(300,300)
  assert(await dialog.locator('.fit-lens').isVisible())
  await page.mouse.down();await page.mouse.up()
  await status('Mark 2')
  await move(300,300);await page.mouse.down();await move(310,287);await page.mouse.up()
  await status('Mark 2')
  await load({sha256:'wrong',marks})
  await status('do not match')
  assert(await button('Fit sliders').isDisabled())
  await load({sha256,marks})
  await status('Seven marks ready')
  await button('Fit sliders').click()
  await status('Adjust marks and retry')
  assert(await button('Fit sliders').isEnabled())
  await button('Undo mark').click()
  await status('Mark 7')
  await button('Turn 90°').click()
  await status('Mark 1')
  await load({sha256,turn:0,marks})
  await status('orientation')
  await load({sha256,turn:90,marks})
  await status('Seven marks ready')
  await button('Cancel').click()
  console.log('Face marks, drag, rotation, retry and file checks passed')
}finally{await browser.close()}
