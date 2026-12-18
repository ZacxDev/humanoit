// Photo-match evaluation: drops every manifest image through the real
// viewport photo match (matchImage) on a running dev server, renders the
// result from the photo's own camera, runs the same detectors on the render
// and scores the difference (measures.js). Images are never committed: fetch
// them with download.mjs first.
//
//   HUMANOIT_URL=http://127.0.0.1:5875/ CHROME=$(which chromium) \
//     node scripts/qa/match-eval/run.mjs [--images DIR] [--out DIR] [--only a,b] [--jobs N] [--overrides FILE] [--extra FILE] [--pose-only]
//
// --overrides: JSON [{file:'/src/app/x.js', from:'NAME=1', to:'NAME=2'}].
//   Each replacement must match EXACTLY ONCE in the served module, or the
//   run fails: a sweep whose edit never landed would report "insensitive".
// --pose-only: skip the face-scope fits (page.js evaluate poseOnly) for
//   quick body/head pose sweeps. Same committed limb angles, but on close-up
//   rows the render differs, so compare pose-only runs only with each other.
// --extra: a manifest-shaped JSON of local-only images (e.g. a private
//   photo). Its rows are written to the output but marked private.
import {chromium} from 'playwright-core'
import {readFile,writeFile,mkdir} from 'node:fs/promises'
import {execFileSync} from 'node:child_process'
import {join,resolve} from 'node:path'
import {parseArgs} from 'node:util'
import {rowOf} from './measures.js'
import {writeReport} from './report.mjs'

const {values:arg}=parseArgs({options:{images:{type:'string',default:'/tmp/hd-eval/img'},out:{type:'string'},
  only:{type:'string'},overrides:{type:'string'},extra:{type:'string'},label:{type:'string'},jobs:{type:'string',default:'1'},'pose-only':{type:'boolean',default:false},
  manifest:{type:'string',default:'tests/app/fixtures/match-eval-manifest.json'}}})
const url=(process.env.HUMANOIT_URL||'http://127.0.0.1:5848/').replace(/\/?$/,'/')
const sha=execFileSync('git',['rev-parse','--short','HEAD'],{encoding:'utf8'}).trim()
const label=arg.label||sha
const out=resolve(arg.out||join('/tmp/hd-eval/runs',label))
await mkdir(out,{recursive:true})
const manifest=JSON.parse(await readFile(arg.manifest,'utf8'))
const extra=arg.extra?JSON.parse(await readFile(arg.extra,'utf8')).images.map(i=>({...i,private:true})):[]
const only=arg.only?.split(',')
const images=[...manifest.images,...extra].filter(i=>!only||only.includes(i.key))
const overrides=arg.overrides?JSON.parse(await readFile(arg.overrides,'utf8')):[]
// Selfie multiclass model for the back/profile measures (HUMANOIT_PACKAGES_ROOT/segment.tflite).
const segmenterBytes=process.env.HUMANOIT_PACKAGES_ROOT?await readFile(join(process.env.HUMANOIT_PACKAGES_ROOT,'segment.tflite')).catch(()=>null):null
if(!segmenterBytes)console.error('segment.tflite not found under HUMANOIT_PACKAGES_ROOT: back/profile hair measures are skipped')

const browser=await chromium.launch({...process.env.CHROME?{executablePath:process.env.CHROME}:{channel:'chrome'},headless:true,
  args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']})

const rows=[]
async function one(image){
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
  let result
  try{
    await page.goto(url+'editor.html')
    await page.waitForFunction(()=>window.humanoit&&!window.humanoit.loading&&document.querySelector('.viewport'),null,{timeout:900000})
    await page.waitForTimeout(2000)
    if(process.env.V)console.error(image.key,'editor ready')
    const bytes=[...await readFile(join(arg.images,image.file??image.key+'.jpg'))]
    result=await page.evaluate(async a=>(await import('/scripts/qa/match-eval/page.js')).evaluate(a),{bytes,type:'image/jpeg',crop:image.crop??null,view:image.expect?.region,poseOnly:arg['pose-only']})
  }catch(e){result={error:String(e?.message||e)}}
  for(const [o,n] of applied)if(n!==1)result={...result,error:`override ${o.file} '${o.from}' matched ${n}× (must be exactly 1)`}
  await context.close()
  if(result.viewPng){await writeFile(join(out,image.key+'.view.png'),Buffer.from(result.viewPng.split(',')[1],'base64'));delete result.viewPng}
  if(result.posePng){await writeFile(join(out,image.key+'.pose.png'),Buffer.from(result.posePng.split(',')[1],'base64'));delete result.posePng}
  if(result.renderPng){await writeFile(join(out,image.key+'.render.png'),Buffer.from(result.renderPng.split(',')[1],'base64'));delete result.renderPng}
  await writeFile(join(out,image.key+'.json'),JSON.stringify({image,errors,...result}))
  const row=rowOf({image,errors,...result})
  rows.push(row)
  console.error(image.key,result.seconds+'s',row.score.region.got,row.notes)
}
// --jobs N: N pages at once (separate renderer processes). Rows keep the
// manifest order.
const queue=[...images]
await Promise.all(Array.from({length:Math.max(1,+arg.jobs||1)},async()=>{while(queue.length)await one(queue.shift())}))
rows.sort((a,b)=>images.findIndex(i=>i.key===a.key)-images.findIndex(i=>i.key===b.key))
await browser.close()
await writeReport(out,rows,label)
console.log(join(out,'report.md'))
