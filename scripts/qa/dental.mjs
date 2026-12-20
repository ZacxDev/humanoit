import {exportTextureSize} from './settings-controls.mjs'
import {studio} from './material-mode.mjs'
import {chromium} from 'playwright-core'
import {mkdir,writeFile,readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {unzipSync} from 'fflate'
import assert from 'node:assert/strict'
import {dentalDefaults,lashTypes,namedFeatures} from '../../src/portrait/head-properties.js'
import {teethControls} from '../../src/head/catalog.js'
const port=process.env.PORT||5848,out='output/qa/dental-'+port+'/'
const named=namedFeatures('ue:Ada')
const preset=named?'ue:Ada':'asian'
const url='http://127.0.0.1:'+port+'/editor.html?qa=1&preset='+preset+'&tab=Face&tool=Features&motion=off'
await mkdir(out,{recursive:true})
const browser=await chromium.launch({channel:'chrome',headless:true})
const results={errors:[],controls:{},handles:[],lashes:{},variants:[]}
const open=async()=>{
 const p=await browser.newPage({acceptDownloads:true,viewport:{width:1496,height:948}})
 p.setDefaultTimeout(30000)
 p.on('pageerror',e=>{console.error(e.message);results.errors.push(e.message)})
 p.on('console',m=>{if(m.type()==='error'){console.error(m.text().slice(0,560));results.errors.push(m.text())}})
 return p
}
const p=await open()
const panel=p.locator('.dental-panel')
const wait=async(page=p)=>{
 await page.waitForFunction(()=>window.forma?.model&&!forma.loading&&document.documentElement.dataset.ready==='true')
 await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
}
const btn=(name,page=p)=>page.getByRole('button',{name,exact:true})
const click=async(name,source=panel)=>{await btn(name,source).click();await wait()}
const shot=id=>p.screenshot({path:out+id+'.jpg',quality:94})
const state=(page=p)=>page.evaluate(()=>{
  const s=forma.s
  return {teeth:s.head.teeth,lashes:s.head.lashes,creatorDental:s.look.creatorDental,creatorLashes:s.look.creatorLashes}
})
const sha=b=>createHash('sha256').update(b).digest('hex')
// Read WebGL directly. The editor's HTML export notification overlaps
// the canvas bounds for a few seconds after a successful download.
const frame=async(page=p)=>page.evaluate(async()=>{
  const gl=forma.stage.renderer.getContext()
  const w=gl.drawingBufferWidth,h=gl.drawingBufferHeight
  const bytes=new Uint8Array(w*h*4)
  forma.stage.render()
  gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,bytes)
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(v=>v.toString(16).padStart(2,'0')).join('')
})
async function get(label,tag=''){
 await btn('Export').click()
 if(label!=='Editable project')await exportTextureSize(p,'1024')
 const event=p.waitForEvent('download')
 await p.locator('.action-row').filter({has:p.getByText(label,{exact:true})}).click()
 const d=await event,file=out+tag+d.suggestedFilename()
 await d.saveAs(file);await wait()
 return file
}
async function jaw(page=p){
 return page.evaluate(()=>({
   eye:forma.crop,inspect:!!forma.model.head.inspectTeeth,expression:forma.s.head.expression,
   teeth:Array.from(forma.model.head.teeth),face:Array.from(forma.model.positions.slice(0,3*24049))
 }))
}
async function number(name,v,root=panel){
 const x=root.getByRole('spinbutton',{name:name+' value',exact:true})
 await x.fill(String(v));await x.press('Enter');await wait()
}
const max=(a,b)=>a.reduce((v,x,i)=>Math.max(v,Math.abs(x-b[i])),0)
const hashArray=v=>sha(new Uint8Array(Float32Array.from(v).buffer))
async function setColor(name,value,root=panel){
 const input=root.locator('input[type=color][aria-label="'+name+'"]')
 await input.evaluate((el,c)=>{
   el.value=c
   for(const k of ['input','change'])el.dispatchEvent(new Event(k,{bubbles:true}))
 },value)
 await wait()
}
async function flag(name){
 await panel.getByText(name,{exact:true}).click();await wait()
}
const pixels=async()=>p.evaluate(async()=>{
 const a=forma.stage.figure.group.getObjectByName('Teeth').geometry.attributes.position.array
 return [...new Uint8Array(await crypto.subtle.digest('SHA-256',a))].join('.')
})
const readGLB=async file=>{
 const bytes=await readFile(file)
 assert.equal(bytes.subarray(0,4).toString(),'glTF')
 const n=bytes.readUInt32LE(12)
 const doc=JSON.parse(bytes.subarray(20,20+n).toString().trim())
 const bin=bytes.subarray(28+n)
 const data=id=>{const v=doc.bufferViews[id];return bin.subarray(v.byteOffset||0,(v.byteOffset||0)+v.byteLength)}
 const mesh=doc.meshes.find(m=>doc.materials[m.primitives[0].material].name==='Enamel and gums')
 assert.ok(mesh,'Teeth material missing')
 const sub=mesh.primitives[0]
 assert.equal(doc.accessors[sub.attributes.POSITION].count,83691)
 const pos=sha(data(doc.accessors[sub.attributes.POSITION].bufferView))
 const mat=doc.materials[sub.material]
 const colors=doc.accessors[sub.attributes.COLOR_0]
 assert.equal(colors.count,doc.accessors[sub.attributes.POSITION].count)
 assert.ok(mat.pbrMetallicRoughness.baseColorTexture)
 assert.ok(mat.pbrMetallicRoughness.metallicRoughnessTexture)
 assert.ok(mat.normalTexture)
 const texture=info=>sha(data(doc.images[doc.textures[info.index].source].bufferView))
 const maps={albedo:sha(data(colors.bufferView)),pigment:texture(mat.pbrMetallicRoughness.baseColorTexture),
   roughness:texture(mat.pbrMetallicRoughness.metallicRoughnessTexture),normal:texture(mat.normalTexture)}
 for(const m of ['Eyelash coverage','Enamel and gums'])assert.ok(doc.materials.some(x=>x.name===m),m)
 return {bytes:bytes.length,maps,pos}
}
try{
 await p.goto(url);await wait();await studio(p)
 assert.deepEqual(await state(),named??{
   teeth:{},lashes:'default',creatorDental:{...dentalDefaults,Whiteness:.7},creatorLashes:undefined
 })
 const base=await jaw()
 assert.ok(base.inspect)
 assert.equal(base.eye,'mouth')
 await shot('initial')
 const normal=await frame()
 await number('Jaw open',.58)
 const opened=await jaw()
 assert.ok(max(opened.teeth,base.teeth)>.008);assert.notEqual(normal,await frame())
 await shot('open')
 await flag('Show teeth')
 const hidden=await jaw()
 assert.ok(!hidden.inspect)
 await flag('Show teeth')
 assert.ok((await jaw()).inspect)
 await click('Expression',p)
 const authored=await jaw()
 assert.ok(!authored.inspect)
 assert.deepEqual(authored.expression,base.expression)
 assert.equal(hashArray(authored.face),hashArray(hidden.face))
 await click('Features',p)
 assert.ok((await jaw()).inspect)
 console.log('PASS · open and restore')
 const diagram=panel.locator('.dental-map')
 for(const c of teethControls.slice(0,10)){
   const slider=diagram.getByRole('slider',{name:'Diagram · '+c.label})
   assert.equal(Number(await slider.getAttribute('aria-valuemin')),c.min)
   assert.equal(Number(await slider.getAttribute('aria-valuemax')),c.max)
   const vertical=await slider.getAttribute('aria-orientation')==='vertical'
   const v=(await state()).teeth[c.id]??0
   await slider.scrollIntoViewIfNeeded()
   const box=await slider.boundingBox()
   const x=box.x+box.width/2,y=box.y+box.height/2
   await p.mouse.move(x,y);await p.mouse.down()
   await p.mouse.move(x+(vertical?0:16),y-(vertical?16:0),{steps:2})
   await p.mouse.up();await wait()
   const after=(await state()).teeth[c.id]
   assert.ok(after>v,c.id+' drag')
   results.handles.push({id:c.id,v,after,vertical})
   await click('Undo (⌘Z)',p)
   assert.equal((await state()).teeth[c.id]??0,v)
   const active=diagram.getByRole('slider',{name:'Diagram · '+c.label})
   await active.press('Home');await wait()
   assert.equal((await state()).teeth[c.id],c.min)
   const low=await pixels()
   await active.press('End');await wait()
   assert.equal((await state()).teeth[c.id],c.max)
   assert.notEqual(await pixels(),low)
   results.controls[c.id]=[c.min,c.max]
   await number(c.label,v)
 }
 console.log('PASS · 10 oriented drag handles, history, shape endpoints and numeric entry')
 for(let k=0;k<=8;k++){
   await number('Variation',k/8)
   results.variants.push(await pixels())
 }
 assert.equal(new Set(results.variants).size,9)
 await number('Variation',.42)
 await number('Overjet',-.34)
 await shot('negative-overjet')
 await click('Smile')
 await number('Gum exposure',1)
 assert.equal(await p.evaluate(()=>forma.drawnDentalPose),'smile')
 const warm=await frame()
 await number('Whiteness',.65)
 const bright=await frame()
 assert.notEqual(warm,bright)
 await number('Gum tone',-.55)
 assert.notEqual(bright,await frame())
 await click('Laugh')
 await click('Uneven')
 const seed=await pixels()
 await number('Variation seed',33)
 assert.notEqual(await pixels(),seed)
 await shot('smile-style')
 await click('Inspect')
 assert.deepEqual((await jaw()).expression,base.expression)
 const tint=await frame()
 await setColor('Teeth color','#f0c5b0')
 assert.notEqual(tint,await frame())
 await setColor('Gum color','#debaf5')
 await setColor('Plaque color','#955427')
 const clean=await frame()
 await number('Dental plaque amount',.88)
 assert.notEqual(clean,await frame())
 await shot('plaque')
 await click('Eyelashes')
 assert.equal(await p.evaluate(()=>forma.crop),'eyes')
 assert.equal(await p.evaluate(()=>!!forma.model.head.inspectTeeth),false)
 const visible=()=>p.evaluate(()=>['Articulated lashes','Eyelash cards'].map(n=>forma.stage.figure.group.getObjectByName(n).visible))
 assert.deepEqual(await visible(),[!named,false])
 await panel.locator('[data-lash=LongThickCurl]').click();await wait()
 assert.deepEqual(await visible(),[true,false])
 await flag('Enable grooms')
 assert.deepEqual(await visible(),[false,true])
 for(const id of lashTypes){
   await panel.locator('[data-lash='+id+']').click();await wait()
   assert.equal((await state()).lashes,id)
   assert.deepEqual(await visible(),[false,id!=='none'])
   results.lashes[id]=await frame()
 }
 assert.equal(new Set(Object.values(results.lashes)).size,7)
 await number('Eyelash melanin',.86)
 await number('Eyelash redness',.04)
 await number('Eyelash roughness',.44)
 const beforePicker=await frame()
 await panel.locator('.lash-color').click({position:{x:12,y:20}});await wait()
 assert.notEqual(beforePicker,await frame())
 await click('Undo (⌘Z)',p)
 assert.ok(Math.abs((await state()).creatorLashes.Melanin-.86)<1e-6)
 await setColor('Dye color','#7c6842')
 await shot('cards')
 await click('Teeth')
 await p.waitForTimeout(380)
 await shot('dental-final')
 console.log('PASS · continuous variations, materials, picker and all six card masks plus None')
 const final=await state(),display=await jaw()
 if(process.argv.includes('--local')){
   const restored=await p.evaluate(async()=>{
     const {readProject,bundle}=await import('/src/app/storage.js')
     const s=await readProject(await bundle(forma.snapshot(true)))
     return {teeth:s.head.teeth,lashes:s.head.lashes,creatorDental:s.look.creatorDental,creatorLashes:s.look.creatorLashes}
   })
   assert.deepEqual(restored,final)
   assert.deepEqual(results.errors,[])
   console.log('PASS · in-memory project round trip, file downloads omitted')
 }else{
   const doc=await get('Editable project')
   const other=await open()
   await other.goto(url);await wait(other);await studio(other)
   const event=other.waitForEvent('filechooser')
   await btn('Import',other).click();await (await event).setFiles(doc)
   await other.waitForFunction(()=>!forma.loading&&forma.s.head.lashes==='LongThickCurl')
   await wait(other)
   assert.deepEqual(await state(other),final)
   await other.close()
   await click('Laugh')
   const withLaugh=await readGLB(await get('Rigged model','laugh-'))
   assert.equal(await p.evaluate(()=>forma.drawnDentalPose),'laugh')
   await click('Inspect')
   const withPreview=await readGLB(await get('Rigged model','preview-'))
   assert.equal(hashArray((await jaw()).face),hashArray(display.face))
   assert.ok((await jaw()).inspect)
   await flag('Show teeth')
   const withoutPreview=await readGLB(await get('Rigged model','authored-'))
   assert.equal(withLaugh.pos,withoutPreview.pos)
   assert.deepEqual(withLaugh.maps,withoutPreview.maps)
   assert.equal(withPreview.pos,withoutPreview.pos)
   assert.deepEqual(withPreview.maps,withoutPreview.maps)
   results.glb=withPreview
   await setColor('Teeth color','#ffffff')
   await number('Dental plaque amount',0)
   const clear=await readGLB(await get('Rigged model','clean-'))
   assert.notEqual(clear.maps.albedo,withoutPreview.maps.albedo)
   assert.equal(clear.maps.roughness,withoutPreview.maps.roughness)
   assert.equal(clear.maps.normal,withoutPreview.maps.normal)
   assert.deepEqual(results.errors,[])
   console.log('PASS · project round trip, expression-safe rig export, dental vertex colors, roughness and normals')
 }
}catch(e){
 await shot('failure');throw e
}finally{
 await writeFile(out+'report.json',JSON.stringify(results,null,2))
 await browser.close()
}
