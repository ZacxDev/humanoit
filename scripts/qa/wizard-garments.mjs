// Local editor integration test. All imported garments, project storage and
// solver responses are synthetic. This is not a visual or physics assessment.
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {mkdtemp,writeFile} from 'node:fs/promises'
import {createServer} from 'node:net'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {unzipSync} from 'fflate'
import {chromium} from 'playwright-core'
import {createBridge} from '../../mcp/bridge.mjs'
import {createGarment,packWardrobe} from '../../src/clothing/wardrobe.js'
import {zfab,zmod} from '../../tests/wizard/garment-fixtures.mjs'

const origin=new URL(process.env.HUMANOIT_URL||'http://127.0.0.1:5876').origin
assert.match(origin,/^http:\/\/(localhost|127\.0\.0\.1):\d+$/)
const port=15867
const filename='Synthetic clothing QA.humanoit'
const apron={
  kind:'custom',spacing:25,
  panels:[
    {id:'bib',placement:'front',grain:15,offsetY:-130,
      points:[{x:0,y:0,pin:true,elastic:{enabled:true,ratio:.92}},{x:240,y:0},{x:240,y:200},{x:0,y:200}]},
    {id:'flounce',placement:'front',offsetY:-330,
      points:[{x:0,y:250},{x:400,y:250},{x:455,y:660,cx:200,cy:715},{x:-55,y:660}]}
  ],
  seams:[{a:{panel:'bib',edge:2},b:{panel:'flounce',edge:0,start:.8,end:.2},strength:.8}],
  pins:[{panel:'bib',x:120,y:12}]
}
const shoes={
  type:'projectShoes',id:'qa-shoes',name:'Synthetic QA footwear',
  geometry:{version:1,closed:true,shoe:{
    sections:[[-53,8,62,0,-4],[-45,29,65,18,-4],[-20,37,59,31,-5],[20,38,34,34,-5],
      [70,45,30,39,-7],[104,50,38,0,-10],[138,49,44,0,-10],[173,34,31,0,-9],[195,3,8,0,-6]],
    heel:{from:-45,to:2,bottom:-10,taper:.7}
  }},
  regions:{upper:{fabric:'leather',material:{color:'#862832'}}}
}
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
const page=await browser.newPage({viewport:{width:1440,height:900},serviceWorkers:'block'})
const bridge=createBridge(origin,port)
const call=(name,args={})=>bridge.call('humanoit_'+name,args)
const version=async()=> (await call('list_outfit')).version
const read=id=>call('read_pattern',{id})
const item=id=>page.evaluate(id=>humanoit.s.wardrobe.items.find(i=>i.id===id),id)
const depth=()=>page.evaluate(()=>humanoit.undo.length)
const errors=[]
page.on('pageerror',error=>errors.push(error.message))
page.on('dialog',dialog=>dialog.type()==='beforeunload'?dialog.accept():dialog.dismiss())

// Test a bind without connecting to any unrelated process on this computer.
async function pair(){
  const probe=createServer()
  probe.listen(port,'127.0.0.1')
  await once(probe,'listening')
  await new Promise(resolve=>probe.close(resolve))
  const code=await page.evaluate(async port=>{
    const {assistant}=humanoit
    assistant.enable(true,{command:'node',args:['mcp/server.mjs'],port},{files:true,capture:true})
    if(assistant.port!==port)throw Error('Unexpected MCP port')
    return (await assistant.pairingLine()).match(/with code ([a-f0-9-]+)/)[1]
  },port)
  await bridge.pair(code)
  const status=await call('inspect')
  assert.ok(status.files&&status.capture&&status.access==='control'&&!status.busy,status.busyReason)
}
async function upload(format,bytes,target={}){
  const data=bytes.toString('base64'),initial=await version()
  const length=await depth()
  // Deliberately split even the small fixtures. No partial edit is allowed.
  const step=2048
  let result
  for(let offset=0;offset<data.length;offset+=step){
    const chunk={offset,data:data.slice(offset,offset+step),final:offset+step>=data.length}
    result=await call('import_garment',{format,version:initial,...target,chunk})
    if(!chunk.final){
      assert.equal(result.nextOffset,offset+step)
      assert.equal(await version(),initial)
      assert.equal(await depth(),length)
    }
  }
  assert.equal(await depth(),length+1)
  assert.notEqual(result.version,initial)
  return result
}
async function capture(dir,label){
  const {image}=await call('capture',{angle:'front',focus:'full',width:512,height:768})
  const buffer=Buffer.from(image.data,'base64')
  assert.equal(buffer.readUInt32BE(16),512)
  assert.equal(buffer.readUInt32BE(20),768)
  await writeFile(join(dir,label+'.png'),buffer,{mode:0o600})
}
async function sew(){
  const block=await call('read_pattern',{kind:'dress'})
  const options={kind:'dress',version:block.version,name:'Synthetic dress',fabric:'woven',
    color:'#8caaff',regions:[{region:'back',color:'#85a2ed'}]}
  const draft=await call('set_pattern',{...options,preview:true})
  assert.ok(draft.vertices>0&&draft.triangles>0&&!draft.applied)
  const dress=await call('set_pattern',options)
  assert.equal(dress.vertices,draft.vertices)
  assert.equal(dress.triangles,draft.triangles)
  const view=await read(dress.id)
  assert.equal(view.name,options.name)
  assert.equal(view.regions.find(r=>r.region==='back').color,'#85a2ed')
  await call('adjust_garment',{id:dress.id,version:view.version,region:'front',
    changes:[{group:'material',key:'color',value:'#6699bb'}]})
  assert.equal((await read(dress.id)).regions.find(r=>r.region==='front').color,'#6699bb')
  const {id}=await call('set_pattern',{version:await version(),pattern:apron,name:'Synthetic apron',
    fabric:'woven',color:'#224466',regions:[{region:'flounce',fabric:'lace',color:'#eeeeee'}]})
  const {pattern,version:before}=await read(id)
  assert.deepEqual(pattern.seams[0].b,apron.seams[0].b)
  assert.deepEqual(pattern.pins,apron.pins)
  pattern.panels[0].points[1].x=270
  const length=await depth()
  await call('set_pattern',{id,version:before,pattern,regions:[{region:'bib',color:'#7799cc'}]})
  assert.equal(await depth(),length+1)
  await assert.rejects(call('set_pattern',{id,version:before,name:'Stale update'}),/changed/)
  await page.getByRole('button',{name:'Undo (⌘Z)',exact:true}).click()
  await page.waitForFunction(n=>!humanoit.loading&&humanoit.undo.length===n,length)
  assert.equal((await read(id)).pattern.panels[0].points[1].x,240)
  await page.getByRole('button',{name:'Redo (⇧⌘Z)',exact:true}).click()
  await page.waitForFunction(n=>!humanoit.loading&&humanoit.undo.length===n,length+1)
  const revised=await read(id)
  assert.deepEqual(revised.pattern,pattern)
  assert.equal(revised.regions.find(r=>r.region==='bib').color,'#7799cc')
  return [dress.id,id]
}
async function imports(){
  const layer=createGarment('custom',{name:'Synthetic tunic'})
  layer.regions.front.material.color='#985463'
  const bytes=Buffer.from(JSON.stringify(packWardrobe({items:[layer],selected:layer.id})))
  const {added:id}=await upload('garment.json',bytes)
  assert.notEqual(id,layer.id)
  assert.equal((await item(id)).regions.front.material.color,'#985463')
  const mod=await upload('zmod',zmod())
  assert.equal(mod.omittedJoins,0)
  assert.equal(mod.skippedParts,0)
  assert.equal((await read(mod.added)).pattern.panels[0].id,'part-1')
  await upload('zfab',zfab(),{id:mod.added,region:'part-1'})
  assert.equal((await item(mod.added)).regions['part-1'].physical.weight,180)
  for(const layerId of [id,mod.added])
    await call('adjust_garment',{id:layerId,visible:false,version:await version()})
  return [id,mod.added]
}
// Inspect live render buffers as well as the serialized layer records.
async function surface(id){
  const meshes=await page.evaluate(id=>{
    const layer=humanoit.clothing.instances().find(r=>r.item.id===id)
    const result=[]
    layer?.instance.group.traverseVisible(obj=>{
      if(!obj.isMesh)return
      const geometry=obj.geometry,positions=geometry.attributes.position
      if(!positions.array.every(Number.isFinite))throw Error('Invalid vertex')
      geometry.computeBoundingBox()
      const {min,max}=geometry.boundingBox
      result.push({vertices:positions.count,triangles:(geometry.index?.count??positions.count)/3,
        width:max.x-min.x,height:max.y-min.y,length:max.z-min.z})
    })
    return result
  },id)
  assert.ok(meshes.some(m=>m.vertices>=3&&m.triangles>=1&&m.width>0&&m.height>0),'A visible mesh has a nonempty surface')
  return meshes
}
async function prop(){
  const part={region:'badge',positions:[-20,-20,165,20,-20,165,20,20,165,-20,20,165],
    indices:[0,1,2,2,3,0],uv:[0,0,40,0,40,40,0,40]}
  const object={type:'projectProp',id:'qa-badge',name:'Synthetic badge',
    geometry:{version:1,anchor:'spine_03',parts:[part]}}
  const {added:id}=await upload('garment.json',Buffer.from(JSON.stringify({version:1,items:[object]})))
  assert.deepEqual((await item(id)).geometry,object.geometry)
  await call('adjust_garment',{id,version:await version(),region:'badge',
    changes:[{group:'material',key:'color',value:'#996622'}]})
  assert.equal((await item(id)).regions.badge.material.color,'#996622')
  return id
}
async function footwear(){
  const {added:id}=await upload('garment.json',Buffer.from(JSON.stringify({version:1,items:[shoes]})))
  const shoe=await item(id)
  assert.deepEqual(shoe.geometry.shoe,shoes.geometry.shoe)
  assert.equal(shoe.regions.upper.material.color,'#862832')
  const outfit=await call('list_outfit',{id})
  assert.ok(!outfit.presets.some(p=>p.type==='projectShoes'))
  const initial=await surface(id)
  await call('adjust_garment',{id,version:outfit.version,changes:[{group:'fit',key:'scale',value:103}]})
  assert.equal((await item(id)).regions.whole.fit.scale,103)
  assert.notDeepEqual(await surface(id),initial,'Scale changes the rendered shoe bounds')
  return id
}
async function bake(id){
  assert.equal((await call('garment_bake_status',{id})).status,'idle')
  const {job}=await call('bake_garment',{id,version:await version()})
  assert.ok(job)
  let status
  for(let i=0;i<100;i++){
    status=await call('garment_bake_status',{id,job})
    if(status.status!=='baking')break
    await page.waitForTimeout(100)
  }
  assert.equal(status.status,'baked',status.message)
  assert.ok(status.applied&&status.progress===100&&status.backend==='cpu')
  assert.ok((await item(id)).drape.offsets.length)
}

try{
  const dir=await mkdtemp(join(tmpdir(),'humanoit-garment-qa-'))
  let project,revision=0,reads=0,solves=0
  await page.context().route('**/*',route=>{
    const req=route.request(),url=new URL(req.url()),path=url.pathname
    if(url.origin!==origin)return route.abort()
    if(path.startsWith('/api/humanoit/projects')){
      if(path.endsWith('/hairstyles'))return route.fulfill({json:{hairstyles:[]}})
      if(!url.search)return route.fulfill({json:{projects:[]}})
      if(url.searchParams.get('file')!==filename)return route.abort()
      if(req.method()==='POST'){
        if(project&&req.headers()['x-project-version']!=='v'+revision)
          return route.fulfill({status:409,json:{error:'Project changed'}})
        project=req.postDataBuffer()
        return route.fulfill({json:{file:filename,version:'v'+(++revision),updated:Date.now()}})
      }
      if(!project)return route.abort()
      reads++
      return route.fulfill({body:project,contentType:'application/octet-stream',headers:{'X-Project-Version':'v'+revision}})
    }
    if(path==='/api/clothing/nedo/garment'){
      solves++
      return route.fulfill({json:{result:req.postDataJSON().positions,stats:{backend:'cpu',device:'CPU',seconds:.01}}})
    }
    if(path==='/api/humanoit/keys')return route.fulfill({json:{gemini:false,tripo:false}})
    if(req.method()!=='GET'||/^\/api\/(forma-|humanoit\/wizard|clothing\/)/.test(path))return route.abort()
    return route.continue()
  })
  await page.goto(origin+'/editor.html?qa=1&preset=asian&motion=off')
  await page.waitForFunction(()=>window.humanoit&&!humanoit.loading,null,{timeout:90000})
  await pair()
  console.log('Paired with the isolated editor')
  const [dress,apronId]=await sew()
  console.log('Sewing, panel edits, undo and redo passed')
  const [tunic,block]=await imports()
  console.log('Synthetic garment, zmod and zfab imports passed')
  const before=solves
  await bake(apronId)
  assert.ok(solves>before)
  console.log('Simulated bake applied')
  const drape=(await item(apronId)).drape
  await page.reload()
  await page.waitForFunction(()=>window.humanoit?.assistant.paired,null,{timeout:90000})
  assert.ok((await call('inspect')).files)
  assert.deepEqual((await item(apronId))?.drape,drape,'An applied bake must survive refresh before the first save')
  assert.equal((await item(tunic)).id,tunic)
  assert.equal((await item(block)).id,block)
  assert.ok(await page.evaluate(()=>humanoit.files.dirty()))
  assert.equal(project,undefined)
  console.log('Recovered the unsaved draft, imported layers and baked drape without writing to Projects')
  const shoesId=await footwear()
  const badge=await prop()
  console.log('Synthetic footwear and joint-bound object passed')
  const visible=[dress,apronId,shoesId,badge]
  const shapes=await Promise.all(visible.map(surface))
  await capture(dir,'before')
  const ids=[...visible,tunic,block]
  const expected=await Promise.all(ids.map(item))
  assert.equal((await call('save_project',{name:filename.split('.')[0]})).file,filename)
  const files=unzipSync(project)
  const saved=JSON.parse(new TextDecoder().decode(files['wardrobe.json']))
  for(const layer of expected)assert.ok(saved.items.some(i=>i.id===layer.id))
  bridge.close()
  reads=0
  await page.reload()
  await page.waitForFunction(file=>window.humanoit?.origin?.file===file&&!humanoit.loading,filename,{timeout:90000})
  assert.ok(reads>0)
  await pair()
  for(const original of expected){
    const restored=await item(original.id)
    assert.equal(restored.name,original.name)
    assert.equal(restored.visible,original.visible)
    for(const key of ['geometry','pattern','regions','drape'])assert.deepEqual(restored[key],original[key],original.name+' '+key)
  }
  assert.equal((await call('garment_bake_status',{id:apronId})).status,'baked')
  for(const [i,id] of visible.entries()){
    const topology=meshes=>meshes.map(({vertices,triangles})=>[vertices,triangles])
    assert.deepEqual(topology(await surface(id)),topology(shapes[i]))
  }
  await capture(dir,'reopened')
  const baseline=await page.evaluate(()=>humanoit.s.look.browColor)
  const id='appearance.browColor.b'
  const blue=parseInt(baseline.slice(-2),16)^127
  await call('set_controls',{changes:[{id,value:blue}]})
  const recovered=await page.evaluate(()=>humanoit.s.look.browColor)
  assert.notEqual(recovered,baseline)
  const disk=project
  await page.reload()
  await page.waitForFunction(()=>window.humanoit?.assistant.paired,null,{timeout:90000})
  assert.ok((await call('inspect')).files)
  assert.equal((await call('list_controls',{ids:[id]})).controls[0].value,blue)
  assert.deepEqual(await page.evaluate(()=>[humanoit.origin.state.look.browColor,humanoit.files.dirty()]),[baseline,true])
  await assert.rejects(call('save_project',{expectedFile:'Other.humanoit'}),/Nothing was saved/)
  assert.equal(project,disk)
  await call('save_project',{expectedFile:filename})
  assert.notEqual(project,disk)
  assert.equal(await page.evaluate(()=>humanoit.files.dirty()),false)
  await page.reload()
  await page.waitForFunction(()=>window.humanoit?.assistant.paired,null,{timeout:90000})
  assert.ok((await call('inspect')).files)
  assert.deepEqual(await page.evaluate(()=>[humanoit.s.look.browColor,humanoit.files.dirty()]),[recovered,false])
  console.log('Recovered an unsaved brow edit, kept the saved reset point, guarded the filename and reopened the saved file cleanly')
  await call('set_controls',{changes:[{id,value:blue^15}]})
  const pendingColor=await page.evaluate(()=>humanoit.s.look.browColor)
  const latest=project
  revision++
  await assert.rejects(call('save_project',{expectedFile:filename}),/changed on disk/)
  await page.reload()
  await page.waitForFunction(file=>window.humanoit?.origin?.file===file&&!humanoit.loading,filename,{timeout:90000})
  assert.deepEqual(await page.evaluate(()=>[humanoit.s.look.browColor,humanoit.files.dirty()]),[recovered,false])
  assert.equal(await page.evaluate(()=>humanoit.files.recovery.copy?.look.browColor),pendingColor)
  await page.getByRole('button',{name:'Project menu'}).click()
  await page.getByRole('menuitem',{name:'Download recovered copy'}).click()
  // The existing download flow packs the copy before showing the terms.
  // Only a user can accept. Exercise the cancel path in this fresh profile.
  await page.getByRole('dialog',{name:'Character package terms'}).getByRole('button',{name:'Cancel'}).click()
  assert.equal(project,latest)
  console.log('Conflicting version preserved. Verified the recovered copy and cancelled at the download terms.')
  assert.deepEqual(errors,[])
  console.log('Garment project save and reload passed. Private synthetic captures in '+dir)
}finally{
  bridge.close()
  await browser.close()
}
