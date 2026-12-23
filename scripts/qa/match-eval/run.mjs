// Photo-match evaluation: drops every manifest image through the real
// viewport photo match (matchImage) on a running dev server, renders the
// result from the photo's own camera, runs the same detectors on the render
// and scores the difference (measures.js). Images are never committed: fetch
// them with download.mjs first.
//
//   HUMANOIT_URL=http://127.0.0.1:5875/ CHROME=$(which chromium) \
//     node scripts/qa/match-eval/run.mjs [--images DIR] [--out DIR] [--only a,b] [--jobs N] [--overrides FILE] [--extra FILE] [--software] [--capture-mouth-candidates] [--mouth-labels FILE]
//
// Renders on the host GPU by default (renderer.mjs GPU_ARGS, ANGLE/OpenGL);
//   the run exits 3 without a report if the page reports a software,
//   unreadable or changing renderer, or the renderer probe times out.
//   --software renders with SwiftShader instead. Every run records the page's
//   UNMASKED_RENDERER_WEBGL in meta.json (and each row's in <key>.json), plus
//   the Chromium and NVIDIA driver versions (informational): fitted sliders
//   differ by renderer, and gate.mjs refuses a run on another renderer than
//   its bars.
//
// --overrides: JSON [{file:'/src/app/x.js', from:'NAME=1', to:'NAME=2'}].
//   Each replacement must match EXACTLY ONCE in the served module, or the
//   run fails: a sweep whose edit never landed would report "insensitive".
// --extra: a manifest-shaped JSON of local-only images (e.g. a private
//   photo). Its rows are written to the output but marked private.
import {chromium} from 'playwright-core'
import {readFile,writeFile,mkdir,realpath} from 'node:fs/promises'
import {execFileSync} from 'node:child_process'
import {join,resolve,sep} from 'node:path'
import {parseArgs} from 'node:util'
import {loadMouthLabels} from './mouth-labels.mjs'
import {saveCandidates,writeBlindSet} from './mouth-files.mjs'
import {rowOf} from './measures.js'
import {writeReport} from './report.mjs'
import {renderMode,chromiumArgs,rendererProblem,withTimeout,NO_GPU_HINT} from './renderer.mjs'

// An unknown option (e.g. the removed --gpu) is a usage error: exit 2.
let arg
try{({values:arg}=parseArgs({options:{images:{type:'string',default:'/tmp/hd-eval/img'},out:{type:'string'},
  only:{type:'string'},overrides:{type:'string'},extra:{type:'string'},label:{type:'string'},jobs:{type:'string',default:'1'},software:{type:'boolean',default:false},
  'capture-mouth-candidates':{type:'boolean'},'mouth-labels':{type:'string'},
  manifest:{type:'string',default:'tests/app/fixtures/match-eval-manifest.json'}}}))}catch(e){console.error(`usage: ${e.message}`);process.exit(2)}
const mode=renderMode({software:arg.software})
const url=(process.env.HUMANOIT_URL||'http://127.0.0.1:5848/').replace(/\/?$/,'/')
const sha=execFileSync('git',['rev-parse','--short','HEAD'],{encoding:'utf8'}).trim()
const label=arg.label||sha
const out=resolve(arg.out||join('/tmp/hd-eval/runs',label))
await mkdir(out,{recursive:true})
const manifest=JSON.parse(await readFile(arg.manifest,'utf8'))
const extra=arg.extra?JSON.parse(await readFile(arg.extra,'utf8')).images.map(i=>({...i,private:true})):[]
const only=arg.only?.split(',')
const images=[...manifest.images,...extra].filter(i=>!only||only.includes(i.key))
const labelFor=await loadMouthLabels(arg['mouth-labels'])
if(arg['mouth-labels'])console.error('Accepted mouth labels',images.filter(i=>labelFor(i.key)).length,'of',images.length)
const capture=arg['capture-mouth-candidates'],cards=[]
if(capture&&(!only||!images.length||images.length!==only.length||new Set(only).size!==only.length))
  throw Error('Capture requires --only with explicit, unique manifest keys')
if(capture){
  const path=await realpath(out),root=await realpath('.')
  if(path===root||path.startsWith(root+sep))throw Error('Capture output must be outside the checkout')
  if(only.some(k=>!/^[-a-zA-Z0-9_]+$/.test(k)||images.filter(i=>i.key===k).length!==1))throw Error('Invalid capture key')
  await mkdir(join(out,'reviewer'),{mode:0o700}) // require a fresh blind set
  await mkdir(join(out,'analysis'),{mode:0o700})
}
const overrides=arg.overrides?JSON.parse(await readFile(arg.overrides,'utf8')):[]
// What made this run, for gate.mjs: a sweep or a dirty tree is not the committed code.
const dirty=execFileSync('git',['status','--porcelain','--untracked-files=no'],{encoding:'utf8'}).split('\n').filter(Boolean).map(l=>l.slice(3))
// Selfie multiclass model for the back/profile measures (HUMANOIT_PACKAGES_ROOT/segment.tflite).
const segmenterBytes=process.env.HUMANOIT_PACKAGES_ROOT?await readFile(join(process.env.HUMANOIT_PACKAGES_ROOT,'segment.tflite')).catch(()=>null):null
if(!segmenterBytes)console.error('segment.tflite not found under HUMANOIT_PACKAGES_ROOT: back/profile hair measures are skipped')

const browser=await chromium.launch({...process.env.CHROME?{executablePath:process.env.CHROME}:{channel:'chrome'},headless:true,
  args:chromiumArgs(mode)})

// The renderer this browser gives a page (WebGL2, as the editor's three.js
// uses), recorded before any row runs and checked again in every row's editor.
const UNMASKED=`(g=>{if(!g)return null;const e=g.getExtension('WEBGL_debug_renderer_info');return e?g.getParameter(e.UNMASKED_RENDERER_WEBGL):null})`
const PROBE_MS=30000
let probeError=null
const renderer=await withTimeout((async()=>{
  const probe=await browser.newPage()
  try{return await probe.evaluate(UNMASKED+`(document.createElement('canvas').getContext('webgl2'))`)}finally{probe.close().catch(()=>{})}
})(),PROBE_MS,'the WebGL renderer probe').catch(e=>{probeError=e.message;return null})
// Informational, not gated: which Chromium and which NVIDIA driver made the run.
const chromiumVersion=browser.version()
let gpuDriver=null
try{gpuDriver=execFileSync('nvidia-smi',['--query-gpu=driver_version','--format=csv,noheader'],{encoding:'utf8',timeout:5000}).trim().split('\n')[0]||null}catch{}
const writeMeta=error=>writeFile(join(out,'meta.json'),JSON.stringify({label,sha,dirty,overrides,mode,renderer,chromium:chromiumVersion,gpuDriver,...error?{rendererError:error}:{}},null,1))
const problem=rendererProblem(mode,renderer)&&[probeError,rendererProblem(mode,renderer)].filter(Boolean).join(': ')
await writeMeta(problem)
console.error('renderer',mode,renderer,'chromium',chromiumVersion,'driver',gpuDriver)
if(problem){
  console.error(problem+'. '+NO_GPU_HINT)
  await withTimeout(browser.close(),5000,'browser close').catch(()=>{})
  process.exit(3)
}
let fatal=null,captureError=null

const rows=[]
async function one(image){
  const mouthLabel=labelFor(image.key)
  const context=await browser.newContext({viewport:{width:1200,height:900}})
  const page=await context.newPage()
  page.setDefaultTimeout(900000)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  // The view measures' segmenter (page.js SEGMENTER), from the packages directory.
  if(segmenterBytes)await page.route(u=>new URL(u).pathname==='/__match-eval/segment.tflite',route=>route.fulfill({body:segmenterBytes,contentType:'application/octet-stream'}))
  if(process.env.V)page.on('console',m=>console.error('[page]',m.text().slice(0,200)))
  const applied=new Map(overrides.map(o=>[o,0]))
  for(const file of new Set(overrides.map(o=>o.file)))
    await page.route(u=>new URL(u).pathname===file,async route=>{
      const response=await route.fetch()
      let body=await response.text()
      for(const o of overrides.filter(o=>o.file===file)){
        const n=body.split(o.from).length-1
        applied.set(o,applied.get(o)+n)
        body=body.replace(o.from,o.to)
      }
      await route.fulfill({response,body})
    })
  let result,own=null
  try{
    await page.goto(url+'editor.html')
    await page.waitForFunction(()=>window.humanoit&&!window.humanoit.loading&&document.querySelector('.viewport'),null,{timeout:900000})
    await page.waitForTimeout(2000)
    if(process.env.V)console.error(image.key,'editor ready')
    // The editor's own context: the renderer the match actually draws with.
    own=await page.evaluate(UNMASKED+`(window.humanoit?.stage?.renderer?.getContext?.())`).catch(()=>null)
    if(mode==='gpu'){
      const why=own!==renderer?`renderer changed: meta '${renderer}', row ${image.key} '${own}'`:rendererProblem(mode,own)
      if(why){fatal??=why;throw new Error(why)}
    }
    const bytes=[...await readFile(join(arg.images,image.file??image.key+'.jpg'))]
    result=await page.evaluate(async a=>(await import('/scripts/qa/match-eval/page.js')).evaluate(a),{mouthLabel,capture:capture&&!!mouthLabel,bytes,type:'image/jpeg',crop:image.crop??null,view:image.expect?.region})
  }catch(e){result={error:String(e?.message||e)}}
  for(const [o,n] of applied)if(n!==1)result={...result,error:`override ${o.file} '${o.from}' matched ${n}× (must be exactly 1)`}
  await context.close()
  if(capture&&mouthLabel&&!result.mouthCapture)captureError??=image.key+': '+(result.error??'Missing candidate capture')
  if(result.mouthCapture)await saveCandidates(out,image.key,result,cards)
  if(result.viewPng){await writeFile(join(out,image.key+'.view.png'),Buffer.from(result.viewPng.split(',')[1],'base64'));delete result.viewPng}
  if(result.renderPng){await writeFile(join(out,image.key+'.render.png'),Buffer.from(result.renderPng.split(',')[1],'base64'));delete result.renderPng}
  await writeFile(join(out,image.key+'.json'),JSON.stringify({image,errors,renderer:own,...result}))
  const row=rowOf({image,errors,...result})
  rows.push(row)
  console.error(image.key,result.seconds+'s',row.score.region.got,row.notes)
}
// --jobs N: N pages at once (separate renderer processes). Rows keep the
// manifest order.
const queue=[...images]
await Promise.all(Array.from({length:Math.max(1,+arg.jobs||1)},async()=>{while(queue.length&&!fatal&&!captureError)await one(queue.shift())}))
rows.sort((a,b)=>images.findIndex(i=>i.key===a.key)-images.findIndex(i=>i.key===b.key))
await browser.close()
if(fatal){
  // A GPU run that fell back is not a GPU run: no report, non-zero exit.
  await writeMeta(fatal)
  console.error(fatal+'. '+NO_GPU_HINT)
  process.exit(3)
}
if(capture){
  if(captureError)throw Error(captureError)
  if(rows.length!==images.length)throw Error('Incomplete capture')
  await writeBlindSet(out,cards)
}
await writeReport(out,rows,label)
console.log(join(out,'report.md'))
