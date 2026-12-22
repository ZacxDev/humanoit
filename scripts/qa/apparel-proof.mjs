// Run from the checkout with Chrome, local character packages and NeDO installed.
// Synthetic references and verdicts test the workflow only. No project, provider,
// pairing or shared editor. Captures stay in a private temp directory.
import assert from 'node:assert/strict'
import {randomInt} from 'node:crypto'
import {mkdtemp,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {chromium} from 'playwright-core'
import {createServer} from 'vite'
import configure from '../../vite.config.js'

const dir=await mkdtemp(join(tmpdir(),'humanoit-apparel-'))
const cacheDir=await mkdtemp('node_modules/.vite-apparel-')
const config=configure({command:'serve',mode:'development'})
const allowed=['dynamic-version','humanoit-private-character-data','humanoit-packages','local-cloth-bake']
const server=await createServer({...config,configFile:false,cacheDir,
  optimizeDeps:{noDiscovery:true,include:[...config.optimizeDeps.include,
    'zod','acorn','three/addons/loaders/FBXLoader.js','three/addons/geometries/RoundedBoxGeometry.js','three/examples/jsm/math/ConvexHull.js']},
  plugins:config.plugins.filter(plugin=>allowed.includes(plugin.name)),
  server:{...config.server,hmr:false,watch:null,host:'127.0.0.1',port:randomInt(49152,65536),strictPort:true}})
let browser
try{
  await server.listen()
  const origin=new URL(server.resolvedUrls.local[0]).origin
  browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']})
  const page=await browser.newPage({viewport:{width:1280,height:800},serviceWorkers:'block'})
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  page.on('response',r=>{if(r.status()>=400)console.warn(r.status(),new URL(r.url()).pathname)})
  page.on('console',msg=>{if(msg.type()==='error')console.error(msg.text().slice(0,300))})
  await page.context().route('**/*',route=>{
    const req=route.request(),url=new URL(req.url())
    if(url.origin!==origin)return route.abort()
    if(url.pathname==='/api/humanoit/projects')return route.fulfill({json:{projects:[]}})
    if(url.pathname==='/api/humanoit/projects/hairstyles')return route.fulfill({json:{hairstyles:[]}})
    if(url.pathname==='/api/humanoit/keys')return route.fulfill({json:{tripo:false,gemini:false}})
    if(req.method()!=='GET'&&url.pathname!=='/api/clothing/nedo/garment')return route.abort()
    return route.continue()
  })
  console.log('Isolated editor',origin,'Private captures',dir)
  await page.goto(origin+'/editor.html?qa=1&preset=asian&tab=Body&motion=off')
  await page.waitForFunction(()=>window.humanoit&&!humanoit.loading,null,{timeout:90000})
  await exercise(page)
  assert.deepEqual(errors,[])
}finally{
  await browser?.close()
  await server.close()
  await rm(cacheDir,{recursive:true,force:true})
}

// Use the normal browser attachment, persistence and approval paths for the
// prerequisite stages. Distinct solid colors identify the source of each crop.
async function seed(){
  const {previewSlots}=await import('/src/wizard/model.js')
  const {openWizard,dispatch}=await import('/src/wizard/controller.js')
  const initial=await openWizard()
  if(initial.started)throw Error('Expected a fresh browser context.')
  const canvas=document.createElement('canvas')
  canvas.width=1024
  canvas.height=1152
  const g=canvas.getContext('2d')
  async function image(slot,index){
    g.fillStyle='rgb('+[50+10*index,100,150]+')'
    g.fillRect(0,0,canvas.width,canvas.height)
    const blob=await new Promise(resolve=>canvas.toBlob(resolve))
    return new File([blob],slot+'.png',{type:blob.type})
  }
  const nodeId='ideation'
  await dispatch({type:'start',files:[await image('input',12)]})
  await dispatch({type:'output',nodeId,slot:'master',files:[await image('master',11)]})
  await dispatch({type:'progress',nodeId,status:'review'})
  await dispatch({type:'approve',nodeId})
  for(const [i,slot] of previewSlots.entries())
    await dispatch({type:'output',nodeId:'previews',slot,files:[await image(slot,i)]})
  await dispatch({type:'approve',nodeId:'previews'})
  return initial.id
}

async function exercise(page){
  const call=(name,args={},capture=true)=>page.evaluate(async({name,args,capture})=>{
    const {runEditorCommand}=await import('/src/automation/editor.js')
    return runEditorCommand(humanoit,'control','humanoit_'+name,args,{capture,files:true})
  },{name,args,capture})
  const wizardId=await page.evaluate(seed)
  const poll=async()=> (await call('wizard_poll',{wizardId})).state
  const ticket=async()=>({wizardId,revision:(await poll()).revision})
  const update=async event=>call('wizard_update',{...await ticket(),event})
  const added=await update({type:'add',title:'Synthetic apron'})
  const nodeId='apparel-'+added.revision
  const node=async()=> (await poll()).nodes[nodeId]
  const submit=()=>update({type:'progress',nodeId,status:'review',agents:[]})
  await update({type:'progress',nodeId,status:'working'})
  const outfit=()=>call('list_outfit')
  let current=await outfit()
  for(const item of current.layers.filter(i=>i.visible))
    current=await call('adjust_garment',{id:item.id,version:current.version,visible:false})
  const pattern={kind:'custom',spacing:25,panels:[
    {id:'bib',placement:'front',offsetY:-300,points:[
      {x:-115,y:0,pin:true},{x:115,y:0},{x:145,y:320},{x:-145,y:320}
    ]}
  ]}
  const {id,version}=await call('set_pattern',{version:current.version,pattern,name:'Synthetic apron',fabric:'woven',color:'#bd4951'})
  assert.deepEqual((await outfit()).layers.filter(i=>i.visible).map(i=>i.id),[id])
  const feature='Hem dye'
  const brief=()=>update({type:'apparelBrief',nodeId,layerIds:[id],maker:'QA maker',features:[feature],weakest:feature})
  const preview=async()=>call('wizard_publish',{...await ticket(),nodeId,slot:'fit-preview',capture:{}})
  const verdict=(role,extra={})=>update({type:'apparelVerdict',nodeId,role,reviewer:'QA '+role,
    verdict:'PASS',notes:'Synthetic workflow test',...extra})
  await brief()
  await preview()
  assert.ok((await node()).outputs['fit-preview'])
  await assert.rejects(verdict('critic'),/bake/i)
  const {job}=await call('bake_garment',{id,version})
  const deadline=Date.now()+180000
  let status
  do{
    await delay(200)
    status=await call('garment_bake_status',{id,job})
  }while(status.status==='baking'&&Date.now()<deadline)
  assert.equal(status.status,'baked',status.message)
  assert.ok(status.applied)
  console.log('Baked sewn layer',status.backend)
  const crop={id,angle:'front',size:512,roi:{x:.4,y:.41,width:.2,height:.2}}
  const detail=async(version,lighting='current',extra={})=>call('capture_garment_detail',
    {...crop,version,lighting,wizard:{...await ticket(),nodeId,feature},...extra})
  await brief()
  await preview()
  assert.ok((await node()).outputs['fit-preview'])
  assert.ok((await node()).apparel.motion)
  await assert.rejects(submit(),/detail/i)
  await assert.rejects(call('capture_garment_detail',{...crop,version:status.version},false),/allow viewport captures/)
  const staleTicket=await ticket()
  await detail(status.version)
  const draft=(await node()).apparel.proofs[0]
  assert.equal(draft.kind,'detail')
  await assert.rejects(detail(status.version,'sweep',{wizard:{...staleTicket,nodeId,feature}}),/Wizard changed/)
  const defect=await verdict('critic',{verdict:'REWORK',notes:'Synthetic defect. The hem dye should be blue.'})
  assert.equal((await node()).apparel.proofs[0].stale,true)
  await assert.rejects(submit(),/REWORK|defect/)
  const dye=await call('adjust_garment',{id,version:status.version,changes:[{group:'material',key:'color',value:'#506496'}]})
  const edit=await call('create_garment_maps',{id,version:dye.version,weave:'plain',repeatMm:30})
  assert.deepEqual(edit.keys,['normalMap','roughnessMap','occlusionMap'])
  assert.notEqual(edit.version,status.version)
  assert.equal((await node()).nextStep.label,'Outfit changed')
  await assert.rejects(verdict('critic'),/changed/i)
  await brief()
  await assert.rejects(detail(status.version),/changed/i)
  await preview()
  const fresh=(await node()).outputs['fit-preview']
  assert.equal((await node()).apparel.proofs.length,0)
  await detail(edit.version)
  const currentDetail=(await node()).apparel.proofs[0]
  assert.equal(currentDetail.meta.layerId,id)
  const material=await call('inspect_garment_material',{id,region:'bib'})
  assert.deepEqual(material.regions[0].maps.filter(m=>m.status==='active'&&m.source==='project')
    .map(m=>m.key).sort(),[...edit.keys].sort())
  assert.notEqual(currentDetail.imageId,draft.imageId)
  assert.equal(currentDetail.meta.cameraKey,draft.meta.cameraKey)
  await assert.rejects(verdict('critic'),/light/i)
  await detail(edit.version,'sweep',{expectedCameraKey:currentDetail.meta.cameraKey})
  console.log('Rework, stale captures, detail and sweep passed')
  for(const angle of ['front','left']){
    await assert.rejects(verdict('critic'),new RegExp('motion.*'+angle,'i'))
    const motion=await call('check_garment_motion',{version:edit.version,angle,wizard:{...await ticket(),nodeId}})
    assert.equal(motion.layers[0].id,id)
    assert.equal(motion.image,undefined)
    const proof=(await node()).apparel.proofs.find(p=>p.kind==='motion-'+angle)
    assert.equal(proof.meta.angle,angle)
    assert.equal(proof.meta.backend,status.backend)
    assert.deepEqual(proof.meta.times,[0,1.4,3.6])
    console.log('Decoded motion',angle,proof.meta.backend)
  }
  await assert.rejects(submit(),/REWORK/i)
  await assert.rejects(verdict('maker'),/critic/i)
  await assert.rejects(verdict('critic',{reviewer:'QA maker'}),/distinct/i)
  await verdict('critic')
  await verdict('maker')
  await assert.rejects(verdict('lead'),/closes/i)
  const closed=await verdict('lead',{correction:'Synthetic dye change checked in the new captures.',closes:[defect.revision]})
  const reviewed=await node()
  assert.equal(reviewed.apparel.defects[0].closedAt,closed.revision)
  assert.equal(reviewed.apparel.verdict,'PASS')
  await submit()
  const pending=await node()
  assert.equal(pending.status,'review')
  assert.ok(pending.outputs['review-sheet'])
  assert.notEqual(pending.outputs['review-sheet'],fresh)
  assert.equal(pending.apparel.decisions.length,0)
  assert.deepEqual(pending.apparel.proofs.map(p=>p.kind).sort(),['detail','light','motion-front','motion-left'])
  for(const {kind,imageId} of [...pending.apparel.proofs,{kind:'review-sheet',imageId:pending.outputs['review-sheet']}]){
    const {image}=await call('wizard_image',{wizardId,imageId})
    const bytes=Buffer.from(image.data,'base64')
    const suffix=image.mimeType==='image/png'?'.png':'.jpg'
    await writeFile(join(dir,kind+suffix),bytes,{mode:0o600})
    await checkImage(page,kind,image)
  }
  // A subsequent dye edit must block even the artist's old sign-off. This
  // uses the same browser action as the dialog, which is unavailable to MCP.
  const previous=await ticket()
  await call('adjust_garment',{id,version:edit.version,changes:[{group:'material',key:'color',value:'#317d58'}]})
  const changed=(await call('wizard_poll',{wizardId,since:previous.revision})).state
  const stale=changed.nodes[nodeId].apparel
  assert.equal(stale.verdict,'UNVERIFIED')
  assert.ok(stale.proofs.every(p=>p.stale))
  await assert.rejects(page.evaluate(async({nodeId,reviewImage})=>{
    const {approveApparel,snapshot}=await import('/src/wizard/controller.js')
    return approveApparel(humanoit,snapshot(),{nodeId,reviewImage,type:'approve'})
  },{nodeId,reviewImage:pending.outputs['review-sheet']}),/changed/i)
  assert.equal((await node()).status,'review')
  console.log('Normal review reached and stale approval rejected. Synthetic workflow only.')
}

async function checkImage(page,kind,image){
  const result=await page.evaluate(async({kind,image})=>{
    const blob=new Blob([Uint8Array.fromBase64(image.data)],{type:image.mimeType})
    const bitmap=await createImageBitmap(blob)
    const {width,height}=bitmap
    const g=new OffscreenCanvas(width,height).getContext('2d')
    g.drawImage(bitmap,0,0)
    bitmap.close()
    const pixel=(x,y)=>[...g.getImageData(x,y,1,1).data.slice(0,3)]
    if(kind==='review-sheet')return {front:pixel(width/8,height/2),side:pixel(width*5/8,height/2)}
    if(kind.startsWith('motion-')){
      const frames=[0,1,2].map(i=>g.getImageData(i*width/3,0,width/3,height).data)
      return {distinct:frames.every((frame,i)=>frame.some((v,j)=>v!==frames[(i+1)%3][j]))}
    }
    const tile=height/(kind==='light'?2:1)
    return {front:pixel(width/4,tile/3),fitted:pixel(width*3/4,tile/3),
      left:pixel(width/4,tile*4/3),right:pixel(width*3/4,tile*4/3)}
  },{kind,image})
  if(kind.startsWith('motion-'))return assert.ok(result.distinct,'Each pose must be distinct')
  assert.deepEqual(result.front,[80,100,150],'Expected the approved dressed front')
  if(kind==='review-sheet')return assert.deepEqual(result.side,[90,100,150],'Expected the approved dressed side')
  assert.ok(result.fitted[2]>result.fitted[0],'Expected the revised blue fabric')
  if(kind==='light')assert.notDeepEqual(result.left,result.right,'Grazing lights must differ')
}
