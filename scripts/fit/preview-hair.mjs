// Render a private .hair in an isolated QA editor. Never attach to a user's tab.
import {chromium} from 'playwright-core'
import {realpath,writeFile,stat} from 'node:fs/promises'
import {existsSync} from 'node:fs'
import {dirname,join} from 'node:path'
const [file,output,origin='http://127.0.0.1:5848']=process.argv.slice(2)
if(!file?.endsWith('.hair')||!output?.endsWith('.png')||!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin))
  throw Error('Usage: node scripts/fit/preview-hair.mjs style.hair NEW.png http://127.0.0.1:PORT')
for(let d=await realpath(dirname(output));d!==dirname(d);d=dirname(d))
  if(existsSync(join(d,'.git')))throw Error('Choose a private destination outside Git.')
if((await stat(file)).size>32e6)throw Error('Oversized hair file.')
const browser=await chromium.launch({channel:'chrome'})
try{
  const page=await browser.newPage({viewport:{width:1450,height:980},reducedMotion:'reduce'})
  page.on('pageerror',e=>console.error(e.message))
  await page.goto(origin+'/editor.html?qa=1&preset=asian&tab=Hair&tool=Hairstyle&motion=off')
  await page.waitForFunction(()=>window.humanoit&&!humanoit.loading)
  const panel=page.locator('.groom-studio')
  const click=name=>panel.getByRole('button',{name,exact:true}).click()
  const select=page.waitForEvent('filechooser')
  await click('Import')
  await (await select).setFiles(file)
  await page.waitForFunction(()=>!humanoit.loading&&humanoit.s.look.groom?.strandOnly&&!humanoit.hairPreview)
  const data=await page.evaluate(async()=>{
    const {runEditorCommand}=await import('/src/automation/editor.js')
    const r=await runEditorCommand(humanoit,'control','humanoit_capture',{angle:'triptych',focus:'head',width:1920,height:640},{capture:true})
    return r.image.data
  })
  await writeFile(output,Buffer.from(data,'base64'),{flag:'wx',mode:0o600})
}finally{await browser.close()}
