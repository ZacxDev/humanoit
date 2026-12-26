// The only modified responses are in disposable Playwright pages. Capture
// actual observations at the solver boundary without re-running detection.
import {chromium} from 'playwright-core'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {chromiumArgs,rendererProblem} from './renderer.mjs'
import {execFileSync} from 'node:child_process'
process.umask(0o077)
const [out,mode,only]=process.argv.slice(2)
if(!['source','control','study','smoke'].includes(mode))throw Error('NEW_OUTPUT source|control|study|smoke [keys]')
const software=['source','smoke'].includes(mode),engine=software?'software':'gpu'
const url='http://127.0.0.1:5899'
const manifest=JSON.parse(await readFile('tests/app/fixtures/match-eval-manifest.json'))
const rows=manifest.images.filter(x=>!only||only.split(',').includes(x.key))
if(!rows.length||rows.some(r=>r.private||!/^[-\w.]+\.jpg$/i.test(r.file)))throw Error('Expected public JPGs')
await mkdir(out)
const sha=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()
const browser=await chromium.launch({executablePath:process.env.CHROME,args:chromiumArgs(engine)})
const hooks={
  'auto-align/index':[
    ['views.push(view)',"views.push(view);if(face&&scope==='face'){window.__contour('input',structuredClone(base.head));window.__contour('view',view);window.__contour('data',data)}"],
    ['fit.state=await refine',"window.__contour('placement',structuredClone(fit.placements[0][1]));window.__contour('first',structuredClone(fit.state.head));fit.state=await refine"],
    ["await progress('Checking face fit'","window.__contour('smiled',structuredClone(fit.state.head));await progress('Checking face fit'"]
  ],
  'appearance/solve':[
    ['if(result.info.changed)state=result.state',"if(result.info.changed)state=result.state; if(key==='cheeks')window.__contour('cheeks',structuredClone(state.head))"]
  ]
}
async function open(){
  const p=await browser.newPage({viewport:{width:1200,height:900},serviceWorkers:'block'})
  await p.route('**/*',r=>new URL(r.request().url()).origin===url?r.continue():r.abort())
  if(mode==='study'||mode==='smoke')for(const [path,changes] of Object.entries(hooks)){
    await p.route(u=>u.pathname==='/src/app/'+path+'.js',async route=>{
      const response=await route.fetch()
      let body=await response.text()
      for(const [from,to] of changes){
        if(body.split(from).length!==2){console.error('Hook drift',path,from);return route.abort()}
        body=body.replace(from,to)
      }
      await route.fulfill({response,body})
    })
  }
  await p.goto(url+'/editor.html')
  await p.waitForFunction(()=>window.humanoit?.stage&&!window.humanoit.loading&&document.querySelector('.viewport'),null,{timeout:240000})
  const renderer=await p.evaluate(()=>{
    const gl=window.humanoit.stage.renderer.getContext()
    return gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL)
  })
  const issue=rendererProblem(engine,renderer)
  if(issue)throw Error(issue)
  return {p,renderer}
}
try{
  const shared=mode==='source'&&await open()
  for(const {key,file,crop,labels} of rows){
    const {p,renderer}=shared||await open()
    const bytes=await readFile(join('/tmp/hd-eval/img',file))
    const result=await p.evaluate(async a=>(await import('/scripts/qa/match-eval/contour-page.js')).evaluateContour(a),
      {bytes:[...bytes],crop,mode})
    await writeFile(join(out,key+'.json'),JSON.stringify({key,file,labels,sha,mode,renderer,...result}))
    console.log(key,result.skip??result.weights?.silent??'control')
    if(!shared)await p.close()
  }
}finally{await browser.close()}
