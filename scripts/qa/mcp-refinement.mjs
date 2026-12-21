// Run against the local development editor with a verified character pack.
import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright-core'
import {Client} from '@modelcontextprotocol/sdk/client/index.js'
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js'

const url=new URL('?qa=1&preset=asian&motion=off',process.env.HUMANOIT_URL||'http://127.0.0.1:5848/editor')
assert(['127.0.0.1','localhost','[::1]'].includes(url.hostname),'Use a loopback development editor')
const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']})
const home=await mkdtemp(join(tmpdir(),'humanoit-mcp-test-'))
const client=new Client({name:'refinement-qa',version:'1.0.0'})
const page=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce'})
const call=(name,args={})=>client.callTool({name:'humanoit_'+name,arguments:args})
async function run(name,args){
  const reply=await call(name,args)
  assert(!reply.isError,reply.content[0].text)
  return reply.structuredContent
}
const camera=()=>page.evaluate(()=>humanoit.view.save())
const ids=['face.jawWidth','expression.smile','neckFit.length','smoothing.cheeks']
const values=async()=> (await run('list_controls',{ids})).controls.map(c=>c.value)
const options={angle:'triptych',focus:'head',width:961,height:320}
async function capture(){
  const reply=await call('capture',options)
  assert(!reply.isError,reply.content[0].text)
  const image=reply.content.find(c=>c.type==='image')
  assert.equal(image.mimeType,'image/png')
  const bytes=Buffer.from(image.data,'base64')
  assert.equal(bytes.readUInt32BE(16),options.width)
  assert.equal(bytes.readUInt32BE(20),options.height)
  const tiles=await page.evaluate(async data=>{
    const png=new Image()
    png.src='data:image/png;base64,'+data
    await png.decode()
    const canvas=document.createElement('canvas')
    canvas.width=canvas.height=32
    const draw=canvas.getContext('2d')
    return [0,1,2].map(i=>{
      draw.drawImage(png,Math.round(i*png.width/3),0,320,320,0,0,32,32)
      return canvas.toDataURL()
    })
  },image.data)
  assert.equal(new Set(tiles).size,3)
  return tiles
}
try{
  await page.goto(url.href)
  await page.waitForFunction(()=>window.humanoit&&!humanoit.loading,null,{timeout:90000})
  assert.equal(new URL(page.url()).origin,url.origin)
  const script=fileURLToPath(new URL('../../mcp/server.mjs',import.meta.url))
  await client.connect(new StdioClientTransport({command:process.execPath,args:[script,url.origin],
    env:{HOME:home,USERPROFILE:home,LOCALAPPDATA:home,XDG_CONFIG_HOME:home}}))
  const port=Number(process.env.HUMANOIT_MCP_PORT||5867)
  const code=await page.evaluate(async port=>{
    humanoit.assistant.enable(true,{port})
    return (await humanoit.assistant.pairingLine()).match(/with code ([a-f0-9-]+)/)[1]
  },port)
  await run('pair',{code,port})
  assert.equal((await run('inspect')).access,'control')
  assert((await call('capture',options)).isError)
  await page.evaluate(()=>humanoit.assistant.setPermission('capture',true))
  for(const area of ['hands','feet']){
    const report=await run('measure_extremity',{area,side:'left'})
    assert.equal(report.digits.length,5)
    assert(report.digits.every(d=>d.lengthMm>0))
  }
  // Exercise the real Measure panel with a detached rig flag. No rig files
  // or persistent edits are needed to check that the fields reflect the lock.
  await page.evaluate(async()=>{
    const {measurePanel}=await import('/src/app/digit-measure.js')
    for(const tab of ['Hands','Feet']){
      const watchers=[],s=humanoit.snapshot()
      const panel=measurePanel({...humanoit,tab,sub:'Measure',s,watch:fn=>watchers.push(fn)})
      const inputs=[...panel.querySelectorAll('input[data-measure]')]
      for(const locked of [false,true,false]){
        s.rig=locked?{version:1,mode:'joints'}:null
        for(const refresh of watchers)refresh()
        if(!inputs.length||!inputs.some(el=>!el.disabled&&el.value)||inputs.some(el=>el.readOnly!==locked))
          throw Error(tab+' measurements do not reflect rig lock')
      }
    }
  })
  const current=async()=> (await run('capture',{angle:'current',width:480,height:320})).cameraKey
  const original=await camera(),key=await current()
  assert(key)
  assert.equal(await current(),key)
  assert.deepEqual(await camera(),original)
  await page.evaluate(()=>humanoit.view.rotate(15,0))
  assert.notEqual(await current(),key)
  await page.evaluate(view=>humanoit.view.restore(view),original)
  const initial=await values(),view=await camera(),before=await capture()
  const preview=await run('get_preview')
  assert.equal(preview.renderStyle,'realistic')
  const illustrated=await run('set_preview',{renderStyle:'anime',animeFace:true,settings:{ink:35,faceLight:60},expected:preview})
  assert.equal(illustrated.animeFaceActive,true)
  assert.equal(illustrated.settings.anime.ink,35)
  assert.equal(await page.evaluate(()=>humanoit.stage.pipeline.id),'anime')
  const anime=await capture()
  assert.notDeepEqual(anime,before)
  const native=await run('set_preview',{renderStyle:'anime',animeFace:false,expected:illustrated})
  assert.equal(native.animeFaceActive,false)
  assert.notDeepEqual(await capture(),anime)
  const real=await run('set_preview',{renderStyle:'realistic',settings:{exposure:.25},expected:native})
  assert.equal(real.settings.realistic.exposure,.25)
  assert.deepEqual(real.settings.anime,illustrated.settings.anime)
  for(const expected of [native,illustrated,preview]){
    await page.evaluate(()=>humanoit.travel(-1))
    assert.deepEqual(await run('get_preview'),expected)
  }
  assert.deepEqual(await values(),initial)
  const restored=await camera()
  for(const key of ['position','target'])for(const [i,n] of view[key].entries())
    assert(Math.abs(n-restored[key][i])<1e-7,'Camera moved during capture')
  const changes=ids.map((id,i)=>({id,expected:initial[i],value:[42,.7,-10,20][i]}))
  await run('set_controls',{changes})
  assert.deepEqual(await values(),[42,.7,-10,20])
  assert((await call('set_controls',{changes})).isError)
  const after=await capture()
  for(const [i,tile] of before.entries())assert.notEqual(tile,after[i])
  await page.evaluate(()=>humanoit.travel(-1))
  assert.deepEqual(await values(),initial)
  // Pick directly from a close-up. A preview, a stale pick and a revoked
  // capture grant must all leave the character and undo history alone.
  const point={focus:'mouth',x:.25,y:.52},brush={point,passes:4}
  const saved=await page.evaluateHandle(()=>({
    head:JSON.stringify(humanoit.s.head),surface:humanoit.model.positions.slice(),depth:humanoit.undo.length
  }))
  const unchanged=()=>page.evaluate(s=>s.head===JSON.stringify(humanoit.s.head)&&
    s.depth===humanoit.undo.length&&s.surface.every((v,i)=>v===humanoit.model.positions[i]),saved)
  const draft=await run('smooth_face',{...brush,preview:true})
  assert(!draft.applied&&draft.count>0&&draft.peakMm>0)
  assert((await call('smooth_face',{...brush,expectedVertex:draft.vertex===0?1:0})).isError)
  assert(await unchanged())
  const edit=await run('smooth_face',{...brush,expectedVertex:draft.vertex})
  assert.deepEqual(edit,{...draft,applied:true})
  assert(await page.evaluate(s=>humanoit.undo.length===s.depth+1&&
    s.surface.some((v,i)=>v!==humanoit.model.positions[i]),saved))
  await page.evaluate(()=>humanoit.travel(-1))
  await page.evaluate(()=>humanoit.assistant.setPermission('capture',false))
  assert((await call('capture',options)).isError)
  assert((await call('smooth_face',brush)).isError)
  assert.deepEqual(await run('smooth_face',{vertex:draft.vertex,passes:4,preview:true}),draft)
  assert(await unchanged())
  await saved.dispose()
  console.log('Refinement passed')
}finally{
  await client.close()
  await browser.close()
  await rm(home,{recursive:true,force:true})
}
