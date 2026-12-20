import {studio} from './material-mode.mjs'
import {chromium} from 'playwright-core'
import {mkdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {humanoitPaths} from '../../services/humanoit-home.mjs'
import {unzipSync} from 'fflate'
import assert from 'node:assert/strict'
import {makeupTypes,maskList,skinLinear,shiftFoundation,makeupFor,makeupDefaults} from '../../src/portrait/makeup.js'

const port=process.env.PORT||5848
const out=process.env.HUMANOIT_QA_MAKEUP_OUT||join(humanoitPaths().privateAssets,'Review','makeup-'+port)
const url='http://127.0.0.1:'+port+'/editor?qa=1&preset=asian&tab=Style&tool=Makeup&motion=off'
await mkdir(out,{recursive:true,mode:0o700})
const browser=await chromium.launch({channel:'chrome',headless:true})
const results={errors:[],requests:[],patterns:{},secondary:{},palette:[],controls:[],colors:[],bake:{}}
const open=async()=>{
 const page=await browser.newPage({acceptDownloads:false,viewport:{width:1496,height:948}})
 page.setDefaultTimeout(30000)
 page.on('pageerror',e=>results.errors.push(e.message))
 page.on('console',m=>{if(m.type()==='error')results.errors.push(m.text())})
 page.on('request',r=>{
   const path=new URL(r.url()).pathname
   if(path.includes('/epic/makeup/'))results.requests.push(path)
 })
 return page
}
const p=await open()
const panel=p.locator('.makeup-panel')
const wait=async(page=p)=>{
 await page.waitForFunction(()=>window.forma?.model&&!forma.loading&&document.documentElement.dataset.ready==='true')
 await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
}
const btn=(name,page=p)=>page.getByRole('button',{name,exact:true})
const click=async(name,source=panel)=>{await btn(name,source).click();await wait()}
const shot=id=>p.screenshot({path:join(out,id+'.jpg'),quality:94})
const state=(page=p)=>page.evaluate(()=>forma.s.look.creatorMakeup)
const sha=b=>createHash('sha256').update(b).digest('hex')
// Compare the live material rather than overlapping UI or notifications.
const frame=async(page=p)=>page.evaluate(async()=>{
 const gl=forma.stage.renderer.getContext()
 const w=gl.drawingBufferWidth,h=gl.drawingBufferHeight
 const bytes=new Uint8Array(w*h*4)
 forma.stage.render()
 gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,bytes)
 return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(v=>v.toString(16).padStart(2,'0')).join('')
})
// Exercise the real bake without triggering downloads or accepting terms.
async function bake(tag,page=p){
 const archive=await page.evaluate(async()=>{
   const {textureBundle}=await import('/src/studio/material-export.js')
   return (await textureBundle(forma.stage,1024,{faceOnly:true})).toBase64()
 })
 const files=unzipSync(Buffer.from(archive,'base64'))
 const [face]=JSON.parse(new TextDecoder().decode(files['materials.json'])).tiles
 const values=results.bake[tag]={}
 for(const [key,{filename}] of Object.entries(face.maps)){
   assert.ok(files[filename].length>1000)
   values[key]=sha(files[filename])
 }
 return values
}

async function sliders(group,keys){
 const container=panel.locator('[data-layer='+group+']')
 assert.equal(await container.locator('input[type=range]').count(),keys.length)
 for(const key of keys){
   const field=container.locator('[data-control=mk-'+group+'-'+key+']')
   const track=field.locator('input[type=range]')
   const label=await track.getAttribute('aria-label')
   const values=[]
   for(const [v,action] of [[0,'Home'],[1,'End']]){
     await track.press(action);await wait()
     assert.equal(Number(await track.inputValue()),v,label)
     assert.equal((await state())[group][key],v,label)
     values.push(await frame())
   }
   assert.notEqual(values[0],values[1],label+' unchanged on face')
   // Set an intermediate value before reset, including defaults at 0 and 1.
   const number=field.locator('input[type=number]')
   await number.fill('0.37');await number.press('Enter');await wait()
   assert.ok(Math.abs((await state())[group][key]-.37)<1e-6,label)
   await click('Reset '+label,field)
   assert.ok(Math.abs((await state())[group][key]-makeupDefaults[group][key])<1e-6,label)
   results.controls.push(label)
 }
}
async function color(group,key,hex){
 const label=group+' '+key.replace(/[A-Z]/g,(c,i)=>(i?' ':'')+c.toLowerCase())
 const input=panel.getByLabel(label,{exact:true})
 const before=await state(),previous=await frame()
 await input.evaluate((el,value)=>{
   el.value=value
   for(const type of ['input','change'])el.dispatchEvent(new Event(type,{bubbles:true}))
 },hex)
 await wait()
 const changed=await state(),painted=await frame()
 assert.equal(await input.inputValue(),hex)
 assert.notDeepEqual(changed[group][key],before[group][key])
 assert.notEqual(painted,previous,label+' unchanged on face')
 if(group==='Foundation')assert.equal(changed.Foundation.PresetIndex,-1)
 await click('Undo (⌘Z)',p);assert.deepEqual(await state(),before)
 assert.equal(await frame(),previous)
 await click('Redo (⇧⌘Z)',p);assert.deepEqual(await state(),changed)
 assert.equal(await frame(),painted)
 await click('Reset '+label)
 assert.deepEqual((await state())[group][key],makeupFor({skin:await p.evaluate(()=>forma.s.look.skin)})[group][key])
 await click('Undo (⌘Z)',p);assert.deepEqual(await state(),changed)
 results.colors.push(label)
}
try{
 await p.goto(url);await wait();await studio(p);await panel.waitFor()
 assert.equal(await panel.locator('[data-layer]').count(),4)
 await click('Default makeup')
 const clean=await frame(),plain=await bake('bare')
 assert.equal(plain.Metallic,undefined)
 await shot('clean')
 for(const [group,types] of Object.entries(makeupTypes)){
   const seen=results.patterns[group]={None:clean}
   for(const id of types.slice(1)){
     await click(group+' · '+id.replace(/[A-Z]/g,(c,i)=>(i?' ':'')+c))
     assert.equal((await state())[group].Type,id)
     assert.equal(await p.evaluate(()=>!!forma.stage.figure.mesh.geometry.userData.toWelded),true)
     seen[id]=await frame()
     if(group==='Eyes'){
       // Panda Smudge intentionally retains the second color without painting it.
       const strength=panel.getByLabel('Eyes secondary strength',{exact:true})
       await strength.press('Home');await wait()
       results.secondary[id]=await frame()!==seen[id]
       assert.equal(results.secondary[id],id!=='PandaSmudge',id+' secondary channel')
       await strength.press('End');await wait()
       assert.equal(await frame(),seen[id],id+' restoration')
     }
   }
   assert.equal(new Set(Object.values(seen)).size,types.length)
   await click(group+' · None')
   assert.equal(await frame(),clean)
   console.log('PASS · '+group+' '+types.length+' distinct views')
 }
 const toggle=async()=>{await panel.locator('[data-layer=Foundation] .tlabel').click();await wait()}
 await toggle()
 assert.equal((await state()).Foundation.bApplyFoundation,true)
 assert.equal(await panel.locator('.mk-palette button').count(),35)
 const skin=skinLinear(await p.evaluate(()=>({skin:forma.s.look.skin})))
 for(let i=0;i<35;i++){
   await click('Foundation shade '+(i+1))
   const f=(await state()).Foundation
   assert.equal(f.PresetIndex,i)
   const expected=shiftFoundation(skin,i)
   for(let k=0;k<4;k++)assert.ok(Math.abs(expected[k]-f.Color[k])<1e-6)
   results.palette.push(await frame())
 }
 assert.equal(new Set(results.palette).size,35)
 await toggle();assert.equal(await frame(),clean)
 await toggle();assert.equal(await frame(),results.palette.at(-1))
 console.log('PASS · 35 rendered swatches, foundation off and on')
 await click('Foundation shade 10')
 await shot('palette')
 await click('Eyes · Cat Eye');await click('Blush · Apple');await click('Lips · Hollywood')
 await sliders('Foundation',['Intensity','Roughness','Concealer'])
 await sliders('Eyes',['Roughness','Opacity','Edge','SecondaryStrength','Metalness'])
 await sliders('Blush',['Intensity','Roughness'])
 await sliders('Lips',['Roughness','Opacity','Metalness'])
 console.log('PASS · 13 slider endpoints, typed values, resets')
 await color('Foundation','Color','#be786e')
 await color('Eyes','PrimaryColor','#315b8c')
 await color('Eyes','SecondaryColor','#86145e')
 await color('Blush','Color','#eb314e')
 await color('Lips','Color','#d80238')
 console.log('PASS · 5 colors, reset, undo and redo')
 const custom=await state(),maps=await bake('custom')
 assert.ok(maps.Metallic)
 assert.notEqual(maps.BaseColor,plain.BaseColor)
 assert.notEqual(maps.Roughness,plain.Roughness)
 await shot('custom')
 const project=await p.evaluate(async()=>{
   const {bundle}=await import('/src/app/storage.js')
   return (await bundle(forma.snapshot(true))).toBase64()
 })
 await panel.getByLabel('Lips metalness',{exact:true}).press('Home');await wait()
 assert.notEqual((await bake('matte')).Metallic,maps.Metallic)
 await click('Remove all')
 assert.deepEqual(maskList(await state()),[])
 assert.equal(await p.evaluate(()=>forma.stage.figure.surface.makeup.enabled),false)
 assert.equal(await frame(),clean)
 assert.deepEqual(await bake('cleared'),plain)
 const other=await open();await other.goto(url);await wait(other);await studio(other)
 assert.equal(await other.evaluate(encoded=>forma.importDocument(
   new File([Uint8Array.fromBase64(encoded)],'makeup.humanoit')),project),true)
 await wait(other)
 results.reopened=await state(other)
 assert.deepEqual(results.reopened,custom)
 assert.deepEqual(await bake('reopened',other),maps)
 assert.deepEqual(results.errors,[])
 if(process.env.HUMANOIT_QA_LEGACY_MAKEUP==='1')assert.equal(new Set(results.requests).size,16)
 else assert.deepEqual(results.requests,[])
 console.log('PASS · clean restoration, in-memory face maps and project round trip')
}catch(e){
 await shot('failure');throw e
}finally{
 await writeFile(join(out,'report.json'),JSON.stringify(results,null,2))
 await browser.close()
}
