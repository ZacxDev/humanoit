import {chromium} from 'playwright-core'
import {readFile,mkdir} from 'node:fs/promises'
import {join} from 'node:path'
import {GPU_ARGS,rendererProblem} from './renderer.mjs'
import {openWithRetry,publish} from './light-resume.mjs'
import {targets,validate,hash,replayModule} from './light-replay.mjs'

process.umask(0o077)
const [archive,out]=process.argv.slice(2)
if(!out)throw Error('light-stills.mjs ARCHIVE OUT')
await mkdir(out,{recursive:true})
const roster=await targets(archive)
const origin='http://127.0.0.1:5899'
const browser=await chromium.launch({executablePath:process.env.CHROME,args:GPU_ARGS})
try{
  for(const row of roster){
    const path=join(out,row.key+'.json')
    const prior=await readFile(path,'utf8').catch(e=>{if(e.code!=='ENOENT')throw e})
    if(prior!==undefined){
      validate(row,JSON.parse(prior))
      console.log('resume',row.key)
      continue
    }
    const bytes=await readFile(join('/tmp/hd-eval/img',row.file))
    if(hash(bytes)!==row.source)throw Error('Source mismatch '+row.key)
    const page=await openWithRetry(async()=>{
      const p=await browser.newPage({viewport:{width:1200,height:900},serviceWorkers:'block'})
      try{
        await p.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort())
        await p.route(u=>u.pathname==='/scripts/qa/match-eval/light-page.js',async route=>{
          const response=await route.fetch()
          const body=replayModule(await response.text())
          await route.fulfill({response,body})
        })
        await p.goto(origin+'/editor.html',{timeout:240000})
        await p.waitForFunction(()=>window.humanoit?.stage&&!window.humanoit.loading&&document.querySelector('.viewport'),null,{timeout:240000})
        return p
      }catch(e){await p.close().catch(()=>{});throw e}
    })
    try{
      const renderer=await page.evaluate(()=>{
        const gl=window.humanoit.stage.renderer.getContext()
        return gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL)
      })
      if(rendererProblem('gpu',renderer)||renderer!==row.renderer)throw Error('Renderer mismatch '+renderer)
      const result=await page.evaluate(async({bytes,crop,selected})=>{
        const {evaluateLight}=await import('/scripts/qa/match-eval/light-page.js')
        window.archivedLighting=selected
        return evaluateLight({bytes,crop,mode:'study'})
      },{bytes:[...bytes],crop:row.crop,selected:row.selected})
      const card={...result,key:row.key,source:row.source,renderer,sha:row.sha}
      validate(row,card)
      await publish(path,card)
      console.log('verified',row.key)
    }finally{await page.close()}
  }
}finally{await browser.close()}
