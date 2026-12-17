// Photo-match evaluation: drops every manifest image through the real
// viewport photo match (matchImage) on a running dev server, renders the
// result from the photo's own camera, runs the same detectors on the render
// and scores the difference (measures.js). Images are never committed: fetch
// them with download.mjs first.
//
//   HUMANOIT_URL=http://127.0.0.1:5875/ CHROME=$(which chromium) \
//     node scripts/qa/match-eval/run.mjs [--images DIR] [--out DIR] [--only a,b] [--jobs N] [--overrides FILE] [--extra FILE]
//
// --overrides: JSON [{file:'/src/app/x.js', from:'NAME=1', to:'NAME=2'}].
//   Each replacement must match EXACTLY ONCE in the served module, or the
//   run fails: a sweep whose edit never landed would report "insensitive".
// --extra: a manifest-shaped JSON of local-only images (e.g. a private
//   photo). Its rows are written to the output but marked private.
import {chromium} from 'playwright-core'
import {readFile,writeFile,mkdir} from 'node:fs/promises'
import {execFileSync} from 'node:child_process'
import {join,resolve} from 'node:path'
import {parseArgs} from 'node:util'
import {score,unreliable,aggregate,markdown} from './measures.js'

const {values:arg}=parseArgs({options:{images:{type:'string',default:'/tmp/hd-eval/img'},out:{type:'string'},
  only:{type:'string'},overrides:{type:'string'},extra:{type:'string'},label:{type:'string'},jobs:{type:'string',default:'1'},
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

const browser=await chromium.launch({...process.env.CHROME?{executablePath:process.env.CHROME}:{channel:'chrome'},headless:true,
  args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']})

const rows=[]
async function one(image){
  const context=await browser.newContext({viewport:{width:1200,height:900}})
  const page=await context.newPage()
  page.setDefaultTimeout(900000)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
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
    result=await page.evaluate(async a=>(await import('/scripts/qa/match-eval/page.js')).evaluate(a),{bytes,type:'image/jpeg',crop:image.crop??null})
  }catch(e){result={error:String(e?.message||e)}}
  for(const [o,n] of applied)if(n!==1)result={...result,error:`override ${o.file} '${o.from}' matched ${n}× (must be exactly 1)`}
  await context.close()
  if(result.renderPng){await writeFile(join(out,image.key+'.render.png'),Buffer.from(result.renderPng.split(',')[1],'base64'));delete result.renderPng}
  await writeFile(join(out,image.key+'.json'),JSON.stringify({image,errors,...result}))
  const flags=unreliable(image.labels,result.found?.face)
  const got={region:result.region??'error',
    hairLength:result.steps?{photo:result.steps.find(s=>s.region==='hair')?.hair?.measure?.length??null,style:result.steps.find(s=>s.region==='hair')?.hair?.style?.length??null}:null,
    freckles:result.steps?.find(s=>s.region==='appearance')?.freckles?.count}
  const photo=result.found?.face&&result.photo?{...result.found.face,...result.photo}:null
  const row={key:image.key,private:!!image.private,flags,seconds:result.seconds,
    notes:[result.error,...errors.slice(0,1),result.render?.error&&'render: '+result.render.error].filter(Boolean).join('; '),
    score:score({photo,render:result.render?.points?result.render:null,expected:image.expect,got})}
  rows.push(row)
  console.error(image.key,result.seconds+'s',row.score.region.got,row.notes)
}
// --jobs N: N pages at once (separate renderer processes). Rows keep the
// manifest order.
const queue=[...images]
await Promise.all(Array.from({length:Math.max(1,+arg.jobs||1)},async()=>{while(queue.length)await one(queue.shift())}))
rows.sort((a,b)=>images.findIndex(i=>i.key===a.key)-images.findIndex(i=>i.key===b.key))
await browser.close()
const pub=rows.filter(r=>!r.private)
const summary=aggregate(pub)
let noise=null
try{noise=JSON.parse(await readFile(join(out,'noise.json'),'utf8'))}catch{}
await writeFile(join(out,'rows.json'),JSON.stringify(rows,null,1))
await writeFile(join(out,'summary.json'),JSON.stringify(summary,null,1))
// The public report never contains private rows; they get their own file.
await writeFile(join(out,'report.md'),markdown({sha:label,rows:pub,summary,noise}))
if(rows.some(r=>r.private))await writeFile(join(out,'report-private.md'),markdown({sha:label+' (private rows)',rows:rows.filter(r=>r.private),summary:aggregate(rows.filter(r=>r.private)),noise}))
console.log(join(out,'report.md'))
