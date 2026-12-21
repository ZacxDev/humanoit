// Exercise the actual Mac copy/paste flow on the local editor. Do not run
// untrusted clipboard text. Reconstruct it independently from a clean build.
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdir,mkdtemp,readdir,realpath,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {humanoitPaths} from '../../services/humanoit-home.mjs'
import {join} from 'node:path'
import {chromium} from 'playwright-core'
import {buildCli} from '../../companion/cli-build.mjs'
import {companionCommand} from '../../src/platform/web/install-command.js'

assert.equal(process.platform,'darwin','Run this check in macOS with npm run dev on port 5848.')
const railway=process.argv.includes('--railway')
const origin=railway?'http://localhost:5872':'http://localhost:5848'
const out='output/playwright/companion/'
await mkdir(out,{recursive:true})
let manifest
await buildCli(({fileName,source})=>{if(fileName.endsWith('manifest.json'))manifest=JSON.parse(source)},railway?'https://humanoit.dev':undefined)
const expected=companionCommand(manifest,origin,'macos').command
const version=manifest.downloads[0].sha256.slice(0,16)
const home=await realpath(await mkdtemp(join(tmpdir(),'humanoit command test-')))
const browser=await chromium.launch({channel:'chrome'})
let child
async function stop(){
  if(!child||child.exitCode!==null||child.signalCode!==null)return
  const stopped=once(child,'exit')
  process.kill(-child.pid,'SIGTERM')
  await stopped
}
async function start(command){
  assert.equal(command,expected)
  child=spawn('/bin/zsh',['-f','-c',command],{cwd:home,detached:true,stdio:['ignore','pipe','pipe'],
    env:{HOME:home,TMPDIR:home,PATH:process.env.PATH,HUMANOIT_IMPORT_ROOT:humanoitPaths().epic}})
  let log=''
  await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('Timed out installing Companion. '+log)),300000)
    child.once('exit',()=>{clearTimeout(timer);reject(Error('Companion exited. '+log))})
    child.once('error',reject)
    child.stderr.on('data',chunk=>{log+=chunk})
    child.stdout.on('data',chunk=>{
      log+=chunk
      if(log.includes('Humanoit Companion ready at http://127.0.0.1:5868')){
        clearTimeout(timer)
        resolve()
      }
    })
  })
  assert(log.includes(join(home,'Humanoit','Companion',version)))
  assert.deepEqual(await readdir(join(home,'Humanoit','Companion')),[version])
  return log
}
try{
  const page=await browser.newPage({viewport:{width:1440,height:900}})
  page.setDefaultTimeout(20000)
  let approvals=0
  page.on('popup',()=>approvals++)
  await page.context().grantPermissions(['clipboard-write','clipboard-read'],{origin})
  await page.goto(origin+'/editor')
  const click=(name,scope=page)=>scope.getByRole('button',{name,exact:true}).click()
  const dialog=page.getByRole('dialog',{name:'Humanoit Companion'})
  await dialog.getByRole('button',{name:'Copy Terminal command'}).waitFor()
  assert(!await page.getByRole('dialog',{name:'Project launcher'}).isVisible())
  await dialog.screenshot({path:out+'install.png'})
  await click('Copy AI instructions',dialog)
  await dialog.getByText('Waiting for connection…').waitFor()
  const instructions=await page.evaluate(()=>navigator.clipboard.readText())
  assert.equal(instructions,await dialog.getByLabel('AI instructions').inputValue())
  assert(instructions.includes(expected))
  await click('Copy Terminal command',dialog)
  await dialog.getByLabel('Install command').waitFor({state:'attached'})
  await dialog.getByText('Copied',{exact:true}).waitFor()
  const command=await page.evaluate(()=>navigator.clipboard.readText())
  assert.equal(command,await dialog.getByLabel('Install command').inputValue())
  await dialog.screenshot({path:out+'copied.png'})
  await start(command)
  await dialog.getByText('Companion is running').waitFor()
  const popup=page.waitForEvent('popup')
  await click('Connect',dialog)
  const approval=await popup
  await approval.getByText(origin,{exact:true}).waitFor()
  await approval.getByText(/until you choose Disconnect/).waitFor()
  await click('Allow connection',approval)
  const files=page.getByRole('dialog',{name:'Editor files'})
  const download=files.getByRole('button',{name:'Download',exact:true})
  await download.waitFor()
  await page.waitForFunction(()=>!document.querySelector('dialog[open] button.primary')?.disabled)
  assert(await download.isEnabled())
  const count=await files.locator('li').count()
  assert(count>0)
  await files.screenshot({path:out+'review.png'})
  await click('Close',files)
  await click('Review editor files')
  await download.waitFor()
  assert.equal(approvals,1)
  console.log('Verified command, install, detection, pairing and single Download button for '+count+' items.')
  await stop()
  await page.reload()
  await dialog.getByText('Start Companion again').waitFor()
  await dialog.screenshot({path:out+'restart.png'})
  await click('Copy Terminal command',dialog)
  await dialog.getByText('Copied',{exact:true}).waitFor()
  const log=await start(await page.evaluate(()=>navigator.clipboard.readText()))
  assert.match(log,/Starting Humanoit Companion from/)
  assert.doesNotMatch(log,/companion\.zip|Preparing local tools/)
  await download.waitFor()
  await page.reload()
  await download.waitFor()
  assert.equal(approvals,1)
  await page.close()
  console.log('Verified local restart, automatic reconnect and reload with one approval.')
}finally{
  await stop()
  await browser.close()
  await rm(home,{recursive:true,force:true})
}
