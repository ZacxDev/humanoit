// Standalone, local-only single-photo study. No eval manifest or shared run directory.
import {execFileSync} from 'node:child_process'
import {chromium} from 'playwright-core'
import {readFile,mkdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {buffer} from 'node:stream/consumers'
import {chromiumArgs,rendererProblem} from './renderer.mjs'

process.umask(0o077)
const [file,out,mode='gpu',arm,marks]=process.argv.slice(2)
if(!out||!['gpu','software'].includes(mode))throw Error('seam.mjs PHOTO NEW_DIRECTORY [gpu|software]')
if(arm&&(!['oracle','auto','preview'].includes(arm)||(arm==='oracle')!==!!marks))throw Error('Use auto, preview or oracle DEV_MARKS.json')
const manual=marks?JSON.parse(await readFile(marks,'utf8')):null
if(arm==='oracle'&&!manual?.band)throw Error('Missing manual tooth target')
const bytes=file==='-'?await buffer(process.stdin):await readFile(file)
await mkdir(out,{mode:0o700})
const url='http://127.0.0.1:'+Number(process.env.SEAM_PORT||5899)
const browser=await chromium.launch({executablePath:process.env.CHROME,args:chromiumArgs(mode)})
try{
  const page=await browser.newPage({serviceWorkers:'block'})
  page.on('pageerror',e=>console.error(e.name))
  await page.route('**/*',r=>new URL(r.request().url()).origin===url?r.continue():r.abort())
  // Expose the production depth pass in this browser only.
  await page.route(url+'/src/app/auto-align/mouth-masks.js*',async r=>{
    const response=await r.fetch()
    await r.fulfill({response,body:await response.text()+'\nexport {renderMasks}'})
  })
  if(arm==='auto'||arm==='preview'){
    // Load only the local archived parser and crop source. No shipped assets or network download.
    const source=name=>execFileSync('git',['show','ab984c51883196fde52dc1cf4820c07d36dbb3f3:src/app/match-image/'+name+'.js'],{encoding:'utf8'})
    const crop=source('mouth-state').split('export const LIGHT')[0]
    const parser=source('mouth-parser')+'\n'+crop
    const model=await readFile(process.env.SEAM_MODEL||join(process.env.HUMANOIT_PACKAGES_ROOT,'mouth-parser.bin'))
    // Vite's dynamic import appends ?import, so the pattern needs a trailing wildcard.
    await page.route(url+'/__seam/parser.js*',r=>r.fulfill({body:parser,contentType:'text/javascript'}))
    await page.route(url+'/__seam/model',r=>r.fulfill({body:model,contentType:'application/octet-stream'}))
  }
  await page.goto(url+'/editor.html')
  await page.waitForFunction(()=>window.humanoit&&!window.humanoit.loading&&document.querySelector('.viewport'),null,{timeout:120000})
  const renderer=await page.evaluate(()=>{
    const gl=window.humanoit.stage.renderer.getContext()
    return gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL)
  })
  if(mode==='gpu'&&rendererProblem(mode,renderer))throw Error('Hardware GPU required')
  console.log(renderer)
  await page.evaluate(async bytes=>{
    const ctx=window.humanoit
    const {matchImage,defaults}=await import('/src/app/match-image/index.js')
    const file=new File([new Uint8Array(bytes)],'source.jpg',{type:'image/jpeg'})
    let found
    const run=await matchImage(ctx,file,{...defaults,detect:async image=>(found=await defaults.detect(image))})
    if(!run?.mouthChoices||!found?.face)throw Error('No front picker offer')
    window.frozenSeam={ctx,face:found.face,camera:run.mouthChoices.camera,state:ctx.snapshot(),file}
  },[...bytes])
  console.log('Fitted')
  const {sheet,log}=arm?await page.evaluate(async ({target,preview})=>
    (await import('/scripts/qa/match-eval/opening-page.js')).openingStudy(window.frozenSeam,target,preview),{target:manual,preview:arm==='preview'})
    :await page.evaluate(async()=>
    (await import('/scripts/qa/match-eval/seam-page.js')).study(window.frozenSeam))
  await writeFile(join(out,'sheet.png'),Buffer.from(sheet.split(',')[1],'base64'))
  await writeFile(join(out,'seam.json'),JSON.stringify({renderer,...log},null,2))
}finally{await browser.close()}
