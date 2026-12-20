// Use only an isolated, local static preview. Substitute OPFS directories
// for the native picker so no test opens or writes the user's Projects.
import {exerciseAssistant} from './mcp.mjs'
import assert from 'node:assert/strict'
import {join,resolve} from 'node:path'
import {spawn} from 'node:child_process'
import {realpath} from 'node:fs/promises'
import {mkdir} from 'node:fs/promises'
import {chromium} from 'playwright-core'
import {epicRoot,modelRoot} from '../../services/epic-paths.mjs'
import {packageBase,packageRoutes,fileRoute} from '../../services/package-catalog.mjs'
import {characterBase} from '../../services/character-catalog.mjs'

import {webServer} from '../../deploy/web.mjs'
import {once} from 'node:events'

// Run the local server in its own process, using the trusted package's
// executable when requested. Chrome stays on the host's native architecture.
const runtimeDir=await realpath(resolve(process.env.HUMANOIT_QA_RUNTIME||'.'))
const command=process.env.HUMANOIT_QA_RUNTIME?
  join(runtimeDir,'bin',process.platform==='win32'?'node.exe':'node'):process.execPath
const server=webServer()
server.listen(0,'127.0.0.1')
await once(server,'listening')
const origin='http://127.0.0.1:'+server.address().port
const local='http://127.0.0.1:5868'
let companion
async function startCompanion(){
  companion=spawn(command,['companion/main.mjs'],{cwd:runtimeDir,stdio:['ignore','pipe','inherit'],
    env:{...process.env,HUMANOIT_EDITOR_ORIGIN:origin,HUMANOIT_EPIC_ROOT:epicRoot,HUMANOIT_PACKAGES_ROOT:modelRoot}})
  await new Promise((ready,fail)=>{
    const timer=setTimeout(()=>fail(Error('Companion startup timed out.')),90000)
    let text=''
    companion.on('error',error=>{clearTimeout(timer);fail(error)})
    companion.once('exit',()=>{clearTimeout(timer);fail(Error('Companion stopped before startup. Check port 5868.'))})
    companion.stdout.on('data',chunk=>{
      text+=chunk
      if(text.includes('Humanoit Companion ready at '+local)){
        clearTimeout(timer)
        ready()
      }
    })
  })
}
const network=[],companionRequests=[]
let requested=false,approved=false,disconnecting=false,popups=0

server.on('request',req=>{
  if(req.method==='HEAD'&&requested&&req.url.startsWith('/companion/'))return
  if(req.method!=='GET'||/^\/(api|head|dna|epic|presets|posing|motion)\//.test(req.url))network.push(req.url)
})
const out='output/playwright/web/'
await mkdir(out,{recursive:true})
const browser=await chromium.launch({channel:'chrome'})
const embedded=process.env.HUMANOIT_QA_NO_SERVICE_WORKER==='1'
const page=await browser.newPage({viewport:{width:1440,height:900},serviceWorkers:embedded?'block':'allow'})
page.setDefaultTimeout(15000)
const errors=[],unexpected=[]
page.on('pageerror',e=>{errors.push(e.message);console.error(e)})
page.on('popup',()=>{popups++})
page.on('console',m=>{if(m.type()==='error')console.log(m.text().slice(0,180))})
page.context().on('request',r=>{
  const url=new URL(r.url())
  if(url.protocol==='http:'||url.protocol==='https:'){
    if(url.origin===local){
      const session=requested&&['/connect','/v1/approve','/v1/status'].includes(url.pathname)
      const read=requested&&approved&&r.method()==='GET'&&
        (url.pathname==='/api/forma-hair/status'||packageRoutes.get(url.pathname)?.includes('GET'))
      const revoke=disconnecting&&url.pathname==='/v1/disconnect'&&r.method()==='POST'
      if(session||read||revoke)companionRequests.push(url.pathname)
      else unexpected.push(r.method()+' '+url.pathname)
    }else if(url.origin!==origin||r.method()!=='GET')unexpected.push(url.pathname)
    if(url.pathname.startsWith('/companion/')&&!requested)unexpected.push(url.pathname)
  }
})
page.on('response',r=>{
  const url=new URL(r.url())
  if(url.origin===origin&&/^\/(api|head|dna|epic|presets|posing)\//.test(url.pathname)&&!r.fromServiceWorker())unexpected.push(url.pathname)
})
const click=name=>page.getByRole('button',{name,exact:true}).click()
async function ready(){
  await page.waitForSelector('html[data-ready=true]',{timeout:45000})
  assert.equal(await page.evaluate(()=>!!navigator.serviceWorker?.controller),!embedded)
  assert.equal(await page.evaluate(()=>window.startupLeak),undefined)
  assert.equal(await page.locator('#loading, #app[inert]').count(),0)
  assert.equal(await page.locator('.pg-nav-gizmo .pg-nav-axis[transform]').count(),6)
}
const setup=page.getByRole('dialog',{name:'Humanoit Companion'})
const launcher=page.getByRole('dialog',{name:'Project launcher'})
const opening=page.locator('#app.opening .viewport')
const settings=page.locator('dialog.settings-window')
const remember=settings.getByRole('checkbox',{name:'Remember this connection'})
const count=path=>companionRequests.filter(item=>item===path).length
function checkWorkspace(start){
  const used=companionRequests.slice(start)
  assert(!used.includes(fileRoute('Runtime/motion/Idle.fmo')))
  for(const path of [packageBase,characterBase])
    assert(used.includes(path),'Missing workspace request '+path)
  assert.equal(count('/connect'),1)
  assert.equal(count('/v1/approve'),1)
  assert.equal(count('/v1/disconnect'),0)
  assert.equal(popups,1)
  assert.deepEqual(unexpected,[])
}
async function connectWorkspace(){
  await setup.getByText('Companion is running').waitFor()
  assert(!await launcher.isVisible())
  assert(await opening.isVisible())
  assert(await setup.getByRole('checkbox',{name:'Remember this connection'}).isChecked())
  assert.deepEqual(unexpected,[])
  const start=companionRequests.length
  const popup=page.waitForEvent('popup')
  await setup.getByRole('button',{name:'Connect',exact:true}).click()
  const approve=await popup
  await approve.getByText(origin,{exact:true}).waitFor()
  approved=true
  await approve.getByRole('button',{name:'Allow connection'}).click()
  await setup.waitFor({state:'hidden',timeout:45000})
  await ready()
  checkWorkspace(start)
}
try{
  await page.addInitScript(()=>{
    // Check painted frames between closing setup and the first usable viewport.
    requestAnimationFrame(function checkLoader(){
      if(document.documentElement.dataset.ready)return
      const app=document.querySelector('#app.pg-editor-shell')
      if(app&&!document.querySelector('dialog:modal')){
        const loader=document.querySelector('#loading')
        const bar=loader?.querySelector('progress')
        if(!loader?.contains(document.elementFromPoint(innerWidth-1,1))||
           getComputedStyle(loader).backgroundColor!=='rgb(28, 26, 24)'||
           !loader.querySelector('.brand')?.offsetHeight||!bar||bar.value>=bar.max||
           (app.querySelector('#view')&&!app.inert)){
          window.startupLeak='Incomplete editor exposed during '+(loader?.innerText||'startup')
          return
        }
      }
      requestAnimationFrame(checkLoader)
    })
    // Catch even a transient prompt during an otherwise successful reload.
    window.companionPrompted=false
    new MutationObserver(changes=>{
      if(changes.some(({target})=>target.matches('dialog[aria-label="Humanoit Companion"]')))
        window.companionPrompted=true
    }).observe(document,{subtree:true,attributes:true,attributeFilter:['open']})
    window.folderRequests=0
    window.showDirectoryPicker=async({id,mode})=>{
      window.folderRequests++
      if(id!=='humanoit-projects'||mode!=='readwrite')throw Error('Unexpected folder request')
      return (await navigator.storage.getDirectory()).getDirectoryHandle('Projects',{create:true})
    }
  })
  // Simulate a missing install without contacting any existing app.
  await page.route(local+'/**',route=>route.abort('connectionrefused'))
  await page.goto(origin)
  await launcher.getByRole('button',{name:'New Project'}).waitFor()
  await page.screenshot({path:out+'launcher.png'})
  assert.equal(await page.getByRole('button',{name:/^(Choose pack|Choose projects|Use Companion|Continue)$/}).count(),0)
  assert.equal(await page.evaluate(()=>window.companionPrompted),false)
  assert.equal(await page.evaluate(()=>window.folderRequests),0)
  assert.deepEqual(companionRequests,[])
  assert.deepEqual(unexpected,[])
  requested=true
  await click('New Project')
  await setup.waitFor()
  assert(await opening.isVisible())
  assert.equal(await page.evaluate(()=>window.companionPrompted),true)
  assert.equal(await setup.getByRole('link',{name:'Download ZIP'}).count(),0)
  const copy=setup.getByRole('button',{name:/^Copy (Terminal|PowerShell) command$/})
  const ai=setup.getByRole('button',{name:'Copy AI instructions',exact:true})
  const preview=setup.getByLabel('Install command')
  const installText=await preview.inputValue()
  const archive=installText.match(/'(https?:[^']+\/companion\/humanoit-companion-cli-[a-f0-9]{16}\.zip)'/)?.[1]
  assert.equal(new URL(archive).origin,origin)
  assert.match(installText,/curl/)
  const download=await page.request.head(archive)
  assert.equal(download.status(),200)
  assert.equal(download.headers()['content-type'],'application/zip')
  // Browsers may block clipboard access. The same text should be selected for manual copying.
  await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText(){throw Error('Denied')}}}))
  await copy.click()
  await setup.getByText(/Clipboard blocked/).waitFor()
  assert(await preview.isVisible())
  assert(await preview.evaluate(el=>document.activeElement===el&&el.selectionStart===0&&el.selectionEnd===el.value.length))
  await ai.click()
  const prompt=setup.getByLabel('AI instructions')
  assert(await prompt.evaluate(el=>document.activeElement===el&&el.selectionStart===0&&el.selectionEnd===el.value.length))
  assert((await prompt.inputValue()).includes(installText))
  await setup.getByText('Show AI instructions').click()
  await page.evaluate(()=>Object.defineProperty(navigator.clipboard,'writeText',{value:text=>{window.copied=text}}))
  await ai.click()
  await setup.getByText('Waiting for connection…').waitFor()
  assert.equal(await page.evaluate(()=>window.copied),await prompt.inputValue())
  assert.match(await setup.innerText(),/Paste into an AI assistant/)
  await copy.click()
  await setup.getByText('Copied',{exact:true}).waitFor()
  assert.equal(await page.evaluate(()=>window.copied),installText)
  assert.match(await setup.innerText(),/press Enter/)
  assert.equal(popups,0)
  await setup.screenshot({path:out+'companion-setup.png'})
  await setup.getByRole('heading',{name:'Companion is required to open the editor.'}).waitFor()
  assert.equal(await setup.getByRole('button',{name:/^(Cancel|Close dialog)$/}).count(),0)
  await page.keyboard.press('Escape')
  await page.mouse.click(4,4)
  assert(await setup.isVisible())
  assert.equal(await opening.locator('canvas').count(),0)
  assert.equal(await page.evaluate(()=>window.folderRequests),0)
  assert.equal(popups,0)
  assert(!companionRequests.includes('/v1/approve'))
  // Reserve the real companion port before allowing browser connections.
  await startCompanion()
  await page.unroute(local+'/**')
  await page.goto(origin+'/editor')
  await connectWorkspace()
  assert.equal(await page.evaluate(()=>window.folderRequests),0)
  await page.screenshot({path:out+'studio.png'})
  await click('Settings')
  await click('Companion')
  assert(await remember.isChecked())
  await page.evaluate(()=>window.addEventListener('humanoit-projects-changed',()=>{window.folderChosen=true},{once:true}))
  await click('Choose Projects folder')
  await page.waitForFunction(()=>window.folderChosen)
  await click('Cancel')
  await settings.waitFor({state:'hidden'})
  await page.locator('.top-save').click()
  const save=page.getByRole('dialog',{name:'Save project as'})
  await save.getByLabel('File name').fill('Web check')
  await save.getByRole('button',{name:'Save',exact:true}).click()
  await save.waitFor({state:'hidden'})
  assert.equal(await page.evaluate(()=>window.folderRequests),1)
  const reloading=companionRequests.length
  await page.reload()
  await ready()
  checkWorkspace(reloading)
  assert.equal(await page.evaluate(()=>window.companionPrompted),false)
  assert.equal(await page.evaluate(()=>window.folderRequests),0)
  assert.equal(await page.locator('.pg-project-tab-name').first().textContent(),'Web check')
  // Exercise the real nested motion workers with the selected package reader.
  // Live playback can start even if the first baked frame never arrives.
  const dynamic=page.getByRole('button',{name:'Dynamic',exact:true})
  await dynamic.click()
  await page.locator('.dynamic-toggle[aria-busy="true"]').waitFor()
  await page.locator('.dynamic-toggle[aria-busy="false"]').waitFor({timeout:180000})
  assert.equal(await dynamic.getAttribute('aria-pressed'),'true','Dynamic stopped before finishing the bake')
  await dynamic.click()
  await click('Settings')
  await click('Companion')
  assert(await remember.isChecked())
  await page.getByText('Connected to this computer',{exact:true}).waitFor()
  await page.getByRole('heading',{name:'3D hair generation'}).waitFor()
  await click('Check this computer')
  await page.getByText('Unchecked',{exact:true}).first().waitFor({state:'hidden',timeout:50000})
  await page.locator('dialog.settings-window').screenshot({path:out+'companion-connected.png'})
  await click('Cancel')
  await exerciseAssistant(page,out,command,join(runtimeDir,'mcp/server.mjs'))
  await click('Settings')
  await click('Companion')
  disconnecting=true
  const disconnected=page.waitForResponse(r=>r.url()===local+'/v1/disconnect')
  await click('Disconnect')
  assert.equal((await disconnected).status(),204)
  approved=disconnecting=false
  assert.equal(count('/v1/disconnect'),1)
  await click('Cancel')
  await page.locator('.top-save').click()
  await page.getByText('Saved Web check.humanoit',{exact:true}).waitFor()
  // Simulate a competing native save. Conflict recovery must keep its bytes.
  await page.evaluate(async()=>{
    const projects=await (await navigator.storage.getDirectory()).getDirectoryHandle('Projects')
    const file=await projects.getFileHandle('Web check.humanoit')
    window.savedProject=await (await file.getFile()).arrayBuffer()
    const writer=await file.createWritable()
    await writer.write('other editor')
    await writer.close()
  })
  await page.locator('.top-save').click()
  await page.getByText(/project changed on disk/).waitFor()
  assert.equal(await page.evaluate(async()=>{
    const projects=await (await navigator.storage.getDirectory()).getDirectoryHandle('Projects')
    const file=await projects.getFileHandle('Web check.humanoit')
    const afterConflict=await (await file.getFile()).text()
    // Keep the next reload focused on the disconnected grant with a valid project.
    const writer=await file.createWritable()
    await writer.write(window.savedProject)
    await writer.close()
    return afterConflict
  }),'other editor')
  await page.reload()
  await setup.getByText('Companion is running').waitFor()
  assert.equal(count('/v1/approve'),1)
  assert.equal(popups,1)
  assert.equal(await page.evaluate(()=>window.folderRequests),0)
  assert.deepEqual(network,[])
  assert.deepEqual(errors,[])
  assert.deepEqual(unexpected,[])
  console.log('Launcher, install, one approval, save, silent reload, MCP, explicit disconnect, reconnect prompt, stale version protection and network isolation passed.')
}catch(e){
  console.log((await page.locator('body').innerText()).slice(-680))
  await page.screenshot({path:out+'failed.png'})
  throw e
}finally{await browser.close();server.close();companion?.kill()}
