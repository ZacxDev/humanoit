import {chromium} from 'playwright-core'
import {mkdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {chromiumArgs,rendererProblem} from './renderer.mjs'

process.umask(0o077)
const out=process.argv[2],mode=process.argv.includes('--software')?'software':'gpu'
const keys=['neutral','lena','orion','mira','kai','noa','ari']
const selected=process.argv.includes('--one')?[process.argv.at(-1)]:keys
if(!out||out.startsWith('-')||!selected.every(key=>keys.includes(key)))
  throw Error('hair-shape.mjs NEW_OUTPUT [--software] [--one HEAD]')
await mkdir(out)
const browser=await chromium.launch({executablePath:process.env.CHROME,args:chromiumArgs(mode)})
try{
  const url='http://127.0.0.1:5899'
  const page=await browser.newPage({serviceWorkers:'block'})
  await page.route('**/*',r=>new URL(r.request().url()).origin===url?r.continue():r.abort())
  await page.goto(url+'/editor.html')
  await page.waitForFunction(()=>window.humanoit?.stage&&!window.humanoit.loading&&document.querySelector('.viewport'),null,{timeout:240000})
  const renderer=await page.evaluate(()=>{
    const gl=window.humanoit.stage.renderer.getContext()
    return gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL)
  })
  console.log(renderer)
  const problem=rendererProblem(mode,renderer)
  if(problem)throw Error(problem)
  for(const key of selected)for(const kind of ['paired','single','loose']){
    const {png,report}=await page.evaluate(async({key,kind,quick})=>{
      const {study}=await import('/scripts/qa/match-eval/hair-shape.js')
      return study(window.humanoit,key,kind,quick)
    },{key,kind,quick:mode==='software'})
    const prefix=join(out,key+'-'+kind)
    await writeFile(prefix+'.png',Buffer.from(png.split(',')[1],'base64'))
    await writeFile(prefix+'.json',JSON.stringify(report,null,2))
    console.log(key,kind,report.samples[0],report.bare)
  }
}finally{await browser.close()}
