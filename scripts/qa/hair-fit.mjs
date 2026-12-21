// Run with the local dev:backend editor and installed character package.
// Only synthetic locks are imported in a temporary browser profile.
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'

const browser=await chromium.launch({channel:'chrome'})
const page=await browser.newPage({viewport:{width:1450,height:980},reducedMotion:'reduce'})
const errors=[]
page.setDefaultTimeout(15000)
page.on('pageerror',e=>{errors.push(e.message);console.error(e)})
const panel=page.locator('.groom-studio')
const click=name=>panel.getByRole('button',{name,exact:true}).click()
async function upload(button,name,json){
  const selected=page.waitForEvent('filechooser')
  await click(button)
  await (await selected).setFiles({name,mimeType:'application/json',buffer:Buffer.from(JSON.stringify(json))})
}
const expand=async title=>{
  const header=panel.locator('summary').filter({hasText:title})
  if(!await header.evaluate(el=>el.parentElement.open))await header.click()
}
const recipe={version:1,name:'Synthetic sweep',locks:[
  {name:'Left',mirror:'Right',width:32,points:[[-10,102,28],[-58,112,37],[-100,20,48],[-114,-102,65],[-92,-229,135]]},
  {name:'Back',width:96,points:[[0,83,-56],[0,66,-121],[0,-140,-115]]}
]}
const state=()=>page.evaluate(()=>{
  const {s,stage,undo}=humanoit,studio=stage.figure.studio
  const shape=s.look.groom.edits.find(e=>e.op==='Shape')
  return {count:shape?.hits.length||0,undo:undo.length,ids:shape?.hits.map(([id])=>id),
    width:Math.max(...studio.styled.out.filter((v,i)=>i%3===0)),preview:studio.view.motion.image.data.some(Boolean)}
})
try{
  await page.goto(new URL('editor.html?qa=1&preset=asian&tab=Hair&tool=Hairstyle&motion=off',
    process.env.HUMANOIT_URL||'http://127.0.0.1:5848/').href)
  await page.waitForFunction(()=>window.humanoit&&!humanoit.loading)
  await upload('Import','test.locks.json',recipe)
  await click('Apply hairstyle')
  await click('Edit hairstyle')
  await expand('Curl locks')
  await panel.getByLabel('Curl preset',{exact:true}).selectOption('ringlets')
  assert.equal(await panel.getByLabel('Curl radius value',{exact:true}).inputValue(),'12.0')
  await panel.getByLabel('Curl direction',{exact:true}).selectOption('reverse')
  const initial=await state()
  await click('Apply curls')
  assert.equal((await state()).undo,initial.undo+1)
  assert.ok((await state()).count>0)
  await page.evaluate(()=>humanoit.travel(-1))
  assert.equal((await state()).count,initial.count)
  if(await panel.getByRole('button',{name:'Edit hairstyle'}).isVisible())await click('Edit hairstyle')
  await expand('Photo overlay')
  await click('Save front')
  const camera=()=>page.evaluate(()=>humanoit.stage.camera.matrixWorld.toArray())
  const front=await camera()
  await page.evaluate(()=>humanoit.view.rotate(125,0))
  await click('Save profile')
  assert.notDeepEqual(await camera(),front)
  await click('Front')
  await page.waitForFunction(a=>humanoit.stage.camera.matrixWorld.elements.every((v,i)=>Math.abs(v-a[i])<1e-5),front)
  await expand('Hair silhouette')
  await click('Show mask')
  await panel.getByText(/Hair \d+ × \d+ px/).waitFor()
  await click('Hide mask')
  await expand('Blend saves')
  await click('Snapshot')
  await expand('Fit silhouette')
  const start=await state()
  const slider=panel.getByRole('slider',{name:'Side width',exact:true})
  await slider.scrollIntoViewIfNeeded()
  const track=await slider.boundingBox()
  const drag=async()=>{
    await page.mouse.move(track.x+track.width/2,track.y+track.height/2)
    await page.mouse.down()
    await page.mouse.move(track.x+track.width*2/3,track.y+track.height/2,{steps:4})
  }
  await drag()
  assert.deepEqual(await state(),{...start,preview:true})
  await page.keyboard.press('Escape')
  await page.mouse.move(track.x+track.width,track.y)
  await page.mouse.up()
  assert.deepEqual(await state(),start)
  await drag()
  await page.mouse.up()
  const wider=await state()
  assert.equal(wider.undo,start.undo+1)
  assert.ok(wider.width>start.width+.005)
  assert.equal(wider.preview,false)
  await click('Apply blend')
  const mixed=await state()
  assert.ok(mixed.width>start.width&&mixed.width<wider.width)
  assert.equal(mixed.undo,wider.undo+1)
  await page.evaluate(()=>humanoit.travel(-1))
  assert.deepEqual(await state(),wider)
  if(await panel.getByRole('button',{name:'Edit hairstyle'}).isVisible())await click('Edit hairstyle')
  await expand('Fit silhouette')
  await upload('Apply fit file','shorter.json',{width:-8,crown:4,drop:-25})
  await page.waitForFunction(n=>humanoit.undo.length===n+1,wider.undo)
  assert.ok((await state()).width<wider.width)
  await page.evaluate(()=>humanoit.view.focus('head','front',false))
  await click('Match front box')
  const edge=page.locator('.hair-fit-edge')
  await edge.waitFor({timeout:3000})
  const rect=await edge.boundingBox()
  const preBox=await state()
  await page.mouse.move(rect.x+rect.width*.05,rect.y)
  await page.mouse.down()
  await page.mouse.move(rect.x+rect.width*.95,rect.y+rect.height-1)
  await page.mouse.up()
  const fitted=await state()
  assert.equal(fitted.undo,preBox.undo+1)
  assert.ok(fitted.width<preBox.width-.004)
  assert.deepEqual(errors,[])
  console.log('Recipe, camera recall, mask, live fit, cancel, release, blend, undo, fit file and front box passed.')
}catch(error){
  console.error((await page.locator('body').innerText()).slice(-1200))
  throw error
}finally{await browser.close()}
