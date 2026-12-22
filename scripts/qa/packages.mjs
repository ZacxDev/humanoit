// Isolated Chrome and loopback servers. No requests to providers, no access
// to the user's project directory, and no real license acceptance.
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {cp,mkdir,mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {humanoitPaths} from '../../services/humanoit-home.mjs'
import {join} from 'node:path'
import {chromium} from 'playwright-core'
import {webServer} from '../../deploy/web.mjs'
import {modelRoute,packageBase} from '../../services/package-catalog.mjs'

const preview=webServer(),requests=[]
preview.on('request',req=>requests.push(req.url))
preview.listen(0,'127.0.0.1')
await once(preview,'listening')
const origin='http://127.0.0.1:'+preview.address().port
const models=await mkdtemp(join(tmpdir(),'humanoit-test-models-'))
const cache=process.env.HUMANOIT_QA_CHARACTER_CACHE
if(cache)await cp(join(cache,'character-5.9'),join(models,'character-5.9'),{
  recursive:true,filter:path=>!path.endsWith('/sources')
})
process.env.HUMANOIT_EPIC_ROOT??=humanoitPaths().epic
process.env.HUMANOIT_PACKAGES_ROOT=models
const {companionServer}=await import('../../companion/main.mjs')
const companion=companionServer({origins:[origin]})
const local='http://127.0.0.1:5868',traffic=[],errors=[]
const out='output/playwright/packages/'
await mkdir(out,{recursive:true})
const browser=await chromium.launch({channel:'chrome'})
const page=await browser.newPage({viewport:{width:1440,height:900}})
page.setDefaultTimeout(12000)
page.on('pageerror',error=>errors.push(error.message))
page.on('response',r=>{
  if(r.url().startsWith(local+packageBase))traffic.push([r.status(),r.url().slice(local.length)])
  if(r.status()>=400)console.log(r.status(),new URL(r.url()).pathname)
})
const click=(name,within=page)=>within.getByRole('button',{name,exact:true}).click()
try{
  companion.listen(5868,'127.0.0.1')
  await once(companion,'listening')
  await page.addInitScript(()=>{
    window.folderRequests=0
    window.showDirectoryPicker=async()=>{
      window.folderRequests++
      throw Error('Package setup must not ask for a Projects folder.')
    }
  })
  await page.goto(origin)
  const dialog=page.getByRole('dialog',{name:'Humanoit Companion'})
  const launcher=page.getByRole('dialog',{name:'Project launcher'})
  await launcher.waitFor()
  assert(!await dialog.isVisible())
  assert.deepEqual(traffic,[])
  await click('New Project',launcher)
  await dialog.getByText('Companion is running').waitFor()
  const popup=page.waitForEvent('popup')
  await click('Connect',dialog)
  const approval=await popup
  await approval.getByText(origin,{exact:true}).waitFor()
  await click('Allow connection',approval)
  await dialog.waitFor({state:'hidden',timeout:45000})
  await page.waitForSelector('html[data-ready=true]',{timeout:45000})
  assert.equal(await page.evaluate(()=>window.folderRequests),0)
  assert.ok(traffic.some(([code,url])=>code===200&&url.endsWith('/Runtime/epic/form-v1.bin')))
  assert.ok(traffic.some(([code,url])=>code===200&&url.endsWith('/Runtime/head/model-v1.bin')))
  await click('Settings')
  await click('Packages')
  const panel=page.getByRole('region',{name:'Packages',exact:true})
  await panel.locator('li').filter({hasText:'Character editor'}).getByText('Installed').waitFor()
  await click('Set up editor files',panel)
  const review=page.getByRole('dialog',{name:'Editor files'})
  await review.getByText('Face landmarks',{exact:true}).waitFor()
  assert.equal(await review.locator('input,li button,li a,li details').count(),0)
  assert.equal(await review.getByText('Body model',{exact:true}).count(),0)
  assert.ok(await review.getByRole('button',{name:'Download',exact:true}).isEnabled())
  await review.screenshot({path:out+'install.png'})
  await click('Close',review)
  await review.waitFor({state:'hidden'})
  assert.ok(!traffic.some(([,url])=>url===modelRoute('face')))
  assert.ok(!requests.some(path=>/^\/(api|epic|head|motion|posing|dna|presets|stockings)\//.test(path)))
  assert.deepEqual(errors,[])
  console.log('Companion pack, Petite, compact download review and cancel passed.',traffic.length,'local requests')
}catch(error){
  console.log((await page.locator('body').innerText()).slice(-600),traffic.slice(-6),errors)
  throw error
}finally{
  await browser.close()
  preview.close()
  companion.close()
  companion.closeAllConnections()
  await rm(models,{force:true,recursive:true})
}
