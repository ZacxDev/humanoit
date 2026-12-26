import {chromium} from 'playwright-core'
import {mkdir,readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {complete,publish,openWithRetry} from './light-resume.mjs'
import {GPU_ARGS,rendererProblem} from './renderer.mjs'

process.umask(0o077)
const [out,mode]=process.argv.slice(2)
if(!out||!['pilot','A','B'].includes(mode))throw Error('light-run.mjs RUN_ROOT pilot|A|B')
const sha=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()
const pilot=['harris','chari-face','jemison-face','smithlake','bonanni','andykim']
const manifest=JSON.parse(await readFile('tests/app/fixtures/match-eval-manifest.json'))
const rows=manifest.images.filter(r=>mode!=='pilot'||pilot.includes(r.key))
if(!rows.length||rows.some(r=>r.private||!/^[-\w.]+\.jpg$/i.test(r.file)))throw Error('Expected public JPGs')
const dir=join(out,mode)
await mkdir(dir,{recursive:true})
const origin='http://127.0.0.1:5899'
async function open(browser){
  return openWithRetry(async()=>{
    const page=await browser.newPage({viewport:{width:1200,height:900},serviceWorkers:'block'})
    try{
      await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort())
      await page.goto(origin+'/editor.html',{timeout:240000})
      await page.waitForFunction(()=>window.humanoit?.stage&&!window.humanoit.loading&&document.querySelector('.viewport'),null,{timeout:240000})
      const renderer=await page.evaluate(()=>{
        const gl=window.humanoit.stage.renderer.getContext()
        return gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL)
      })
      const issue=rendererProblem('gpu',renderer)
      if(issue)throw Error(issue)
      return {page,renderer}
    }catch(e){
      await page.close().catch(()=>{})
      throw e
    }
  })
}
const browser=await chromium.launch({executablePath:process.env.CHROME,args:GPU_ARGS})
try{
  for(const {key,file,crop,labels} of rows){
    const bytes=await readFile(join('/tmp/hd-eval/img',file))
    const source=createHash('sha256').update(bytes).digest('hex')
    const path=join(dir,key+'.json')
    const pins={sha,mode,source,key}
    if(await complete(path,pins)){console.log('resume',key);continue}
    const {page,renderer}=await open(browser)
    try{
      const result=await page.evaluate(async arg=>(await import('/scripts/qa/match-eval/light-page.js')).evaluateLight(arg),
        {bytes:[...bytes],crop,mode:mode==='pilot'?'control':'study'})
      await publish(path,{...pins,file,labels,renderer,...result})
      console.log(mode,key,result.skip??result.group??'matched control')
    }finally{await page.close()}
  }
}finally{await browser.close()}
