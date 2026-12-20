import assert from 'node:assert/strict'
import test from 'node:test'
import {Client} from '@modelcontextprotocol/sdk/client/index.js'
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js'
import {runEditorCommand} from '../../src/automation/editor.js'
import {commands} from '../../src/automation/wizard-protocol.js'
import {dispatchWizard} from '../../src/automation/wizard.js'
import {createWizard} from '../../src/wizard/model.js'

const wizardId=crypto.randomUUID(),revision=1
const edit={wizardId,revision}
const nodeId='body',slot='front'
const poll='humanoit_wizard_poll',update='humanoit_wizard_update',publish='humanoit_wizard_publish'
const opts={signal:new AbortController().signal,guard(){}}

test('the stdio service advertises the complete wizard schema and process guide',async t=>{
  const client=new Client({name:'wizard-test',version:'1'})
  t.after(()=>client.close())
  await client.connect(new StdioClientTransport({command:process.execPath,args:['mcp/server.mjs','http://127.0.0.1:5850']}))
  const {tools}=await client.listTools()
  for(const name of Object.keys(commands))assert.ok(tools.some(tool=>tool.name===name))
  for(const name of ['capture_garment_detail','garment_fit_map','inspect_garment_material','set_garment_map',
    'create_garment_maps','inspect_sewing'])assert.ok(tools.some(tool=>tool.name==='humanoit_'+name),name)
  const tool=tools.find(tool=>tool.name==='humanoit_wizard_image')
  assert.deepEqual(tool.outputSchema.required,['imageId'])
  const {contents}=await client.readResource({uri:'humanoit://wizard'})
  assert.match(contents[0].text,/humanoit_wizard_poll/)
  assert.match(contents[0].text,/humanoit_head_overview/)
  assert.match(contents[0].text,/"slot":"fit-preview","capture":\{\}/)
  assert.match(contents[0].text,/face-front.*face-side/)
  assert.match(contents[0].text,/"nodeId":"apparel-23","status":"review","agents":\[\]/)
  assert.match(contents[0].text,/specialist owns fitting, corrections, matched captures and delivery/)
  const guide=await client.readResource({uri:'humanoit://guide'})
  assert.ok(tools.find(tool=>tool.name==='humanoit_save_project').inputSchema.properties.expectedFile)
  for(const text of [contents[0].text,guide.contents[0].text]){
    assert.match(text,/Reserve `done` for Assembly only/)
    assert.match(text,/Save each applied change/)
    assert.match(text,/humanoit_save_project/)
    assert.match(text,/expectedFile/)
    assert.match(text,/humanoit:\/\/stylization/)
  }
  const preview=tools.find(tool=>tool.name==='humanoit_set_preview')
  assert.deepEqual(preview.inputSchema.properties.renderStyle.enum,['realistic','anime'])
  assert.equal(tools.find(tool=>tool.name==='humanoit_get_preview').annotations.readOnlyHint,true)
  const style=await client.readResource({uri:'humanoit://stylization'})
  for(const term of ['humanoit_get_preview','humanoit_set_preview','animeFaceActive','fit-preview'])
    assert.ok(style.contents[0].text.includes(term))
  const {resources}=await client.listResources()
  for(const name of ['fitting','face','tripo','smoothing','first-pass','portrait','anime','clothing','clothing-materials']){
    const uri='humanoit://'+name
    assert.ok(resources.some(r=>r.uri===uri),uri)
    const {contents}=await client.readResource({uri})
    assert.ok(contents[0].text.length>250,uri)
  }
  const head=tools.find(tool=>tool.name==='humanoit_head_overview')
  assert.ok(head.inputSchema.properties.wizardId)
  const fit=tools.find(tool=>tool.name==='humanoit_fit_head')
  for(const flag of ['guardMotion','refine'])assert.ok(fit.inputSchema.properties[flag])
})

test('only explicit wizard capabilities are exposed',t=>{
  const original=globalThis.document
  globalThis.document={querySelector:()=>null}
  t.after(()=>{if(original)globalThis.document=original;else delete globalThis.document})
  const call=(name,args,access='control',options={})=>runEditorCommand({},access,name,args,options)
  assert.throws(()=>call(poll,{}),/Invalid/)
  assert.throws(()=>call(poll,{wizardId},'inspect',{capture:true}),/Inspect only/)
  assert.throws(()=>call(poll,{wizardId}),/allow viewport captures/)
  assert.throws(()=>call(update,{...edit,event:{type:'scan',nodeId}},'control',{capture:true}),/allow project files/)
  const parse=event=>commands[update].inputSchema.safeParse({...edit,event}).success
  for(const type of ['approve','reject','tripo','start','template','scanned','resume','pause','fitPreview'])
    assert.equal(parse({type,nodeId}),false)
  for(const key of ['template','review-sheet','fit-preview'])
    assert.equal(parse({type:'output',nodeId,slot:key,images:[crypto.randomUUID()]}),false)
  assert.equal(parse({type:'progress',nodeId,status:'review',images:[crypto.randomUUID()]}),false)
  assert.equal(commands[publish].inputSchema.safeParse({...edit,nodeId,slot:'review-sheet',capture:{}}).success,false)
  assert.equal(parse({type:'progress',nodeId,status:'approved'}),false)
  assert.equal(parse({type:'progress',nodeId,status:'done'}),true)
  assert.equal(parse({type:'generate',nodeId:'previews',job:'face',url:'https://example.org'}),false)
  assert.equal(parse({type:'generate',nodeId:'previews',job:'face'}),true)
  assert.equal(commands[publish].inputSchema.safeParse({...edit,nodeId,slot}).success,false)
  assert.equal(commands[publish].inputSchema.safeParse({...edit,nodeId,slot,capture:{},chunk:{}}).success,false)
})

test('a poll strips internal fields and hides scan storage without mutating live state',async()=>{
  const state={...createWizard(),id:wizardId,revision,providerKey:'private'}
  const scanId=crypto.randomUUID()
  state.nodes.body.scanId=scanId
  state.nodes.body.scanFile='wizard-body-'+scanId+'.glb'
  state.nodes.body.internal='hidden'
  const command=async()=>({id:wizardId,revision,state})
  const read=async files=>commands[poll].outputSchema.parse(await dispatchWizard(command,{},poll,{wizardId},{...opts,files})).state
  const hidden=await read(false)
  assert.equal(hidden.nodes.body.scanFile,undefined)
  assert.equal(hidden.nodes.body.scanId,undefined)
  assert.equal(hidden.nodes.body.internal,undefined)
  assert.equal(hidden.providerKey,undefined)
  assert.equal((await read(true)).nodes.body.scanFile,state.nodes.body.scanFile)
  assert.equal(state.nodes.body.scanId,scanId)
})

test('a poll distinguishes blocked and silent makers without rewriting saved work',async()=>{
  const state={...createWizard(),id:wizardId,revision,started:true}
  const agents=[{id:'tailor',name:'Tailor',tokens:null,summary:'Sewing'}]
  const id='apparel-6'
  const piece=state.nodes[id]={...state.nodes.clothing,id,status:'working',agents,reportedAt:1}
  const command=async()=>({id:wizardId,revision,state})
  const read=async()=>{
    const result=await dispatchWizard(command,{},poll,{wizardId},opts)
    return commands[poll].outputSchema.parse(result).state.nodes[id]
  }
  const silent=await read()
  assert.equal(silent.activity,'inactive')
  assert.equal(silent.status,'working')
  assert.deepEqual(silent.agents,[])
  assert.equal(piece.agents,agents)
  piece.waiting=true
  assert.equal((await read()).activity,'queued')
  delete piece.waiting
  piece.reportedAt=Date.now()
  assert.deepEqual((await read()).agents,agents)
  assert.equal((await read()).activity,'working')
})

test('fit-preview requests go through the local two-angle capture only',async()=>{
  const writes=[]
  const command=async(name,args)=>{
    if(name===poll)return {id:wizardId,revision}
    writes.push(args.event)
    return {id:wizardId,revision:revision+1}
  }
  const call=fields=>dispatchWizard(command,{},publish,
    commands[publish].inputSchema.parse({...edit,nodeId,slot:'fit-preview',...fields}),opts)
  const chunk={mimeType:'image/png',offset:0,data:'iVBORw==',final:true}
  await assert.rejects(call({chunk}),/capture/)
  await assert.rejects(call({nodeId:'head',slot:'comparison',chunk}),/fit-preview/)
  await assert.rejects(call({nodeId:'result',capture:{}}),/Body/)
  await assert.rejects(call({revision:revision-1,capture:{}}),/changed/)
  const fits=['body','head','hair','clothing','apparel-7']
  for(const nodeId of fits)await call({nodeId,capture:{}})
  assert.deepEqual(writes,fits.map(nodeId=>({type:'fitPreview',nodeId})))
})

test('partial uploads stay bound to one grant, target and revision and commit only when complete',async()=>{
  const transfer={}
  let writes=0,current=revision,file
  const command=async(name,args)=>{
    if(name===poll)return {id:wizardId,revision:current}
    assert.equal(name,update)
    assert.equal(args.event.type,'output')
    file=args.event.files[0]
    writes++
    return {id:wizardId,revision:current+1}
  }
  const send=(offset,data,final,options={},target={})=>{
    const args=commands[publish].inputSchema.parse({...edit,nodeId,slot,...target,chunk:{mimeType:'image/png',offset,data,final}})
    return dispatchWizard(command,{},publish,args,{...opts,transfer,...options})
  }
  const start=()=>send(0,'iVBO',false)
  assert.equal((await start()).nextOffset,4)
  await assert.rejects(send(4,'Rw==',true,{transfer:{}}),/interrupted/)
  await assert.rejects(send(4,'Rw==',true,{}, {slot:'other'}),/interrupted/)
  await start()
  current++
  await assert.rejects(send(4,'Rw==',true),/changed/)
  assert.equal(writes,0)
  current=revision
  await start()
  assert.deepEqual(await send(4,'Rw==',true),{id:wizardId,revision:2})
  assert.equal(writes,1)
  assert.equal(file.type,'image/png')
  assert.equal(file.name,'front.png')
  assert.equal(Buffer.from(await file.arrayBuffer()).toString('base64'),'iVBORw==')
  await assert.rejects(send(4,'Rw==',true),/interrupted/)
})
