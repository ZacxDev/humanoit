// Synthetic head renders with exact rig-vertex labels (spike, P0).
//
//   HUMANOIT_URL=http://127.0.0.1:5884/ CHROME=/path/to/chromium \
//     node scripts/synth/run.mjs --out /tmp/synth/run1 --count 500 --jobs 2 --size 384 [--gpu vulkan|swiftshader] [--check 12] [--seeds 3,17,40]
//
// Needs a dev server (vite --mode backend) on HUMANOIT_URL. Each job is one
// page with its own copy of the editor; seeds are dealt round-robin, so a run
// is reproducible from (--seed, --count) whatever --jobs is.
// Writes <out>/img/<seed>.jpg, <out>/labels.jsonl (one row per sample) and
// <out>/summary.json. --check N also writes overlays and per-label depth
// residuals for the first N seeds (<out>/overlay/<seed>.png).
import {chromium} from 'playwright-core'
import {mkdir,writeFile,readFile,appendFile} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {parseArgs} from 'node:util'

const {values:arg}=parseArgs({options:{out:{type:'string',default:'/tmp/synth/run'},count:{type:'string',default:'100'},
  jobs:{type:'string',default:'1'},size:{type:'string',default:'384'},gpu:{type:'string',default:'vulkan'},
  seed:{type:'string',default:'1'},check:{type:'string',default:'0'},draws:{type:'string',default:'1'},warmup:{type:'string',default:'5'},'label-shift':{type:'string',default:'0'},seeds:{type:'string'}}})
const url=(process.env.HUMANOIT_URL||'http://127.0.0.1:5884/').replace(/\/?$/,'/')
const list=arg.seeds?.split(',').map(Number)
const out=resolve(arg.out),count=list?list.length:+arg.count,jobs=Math.max(1,+arg.jobs),size=+arg.size,check=+arg.check,first=+arg.seed
await mkdir(join(out,'img'),{recursive:true})
if(check)await mkdir(join(out,'overlay'),{recursive:true})
const vertices=JSON.parse(await readFile(new URL('./vertices.json',import.meta.url),'utf8'))
const flags={vulkan:['--use-angle=vulkan','--enable-features=Vulkan','--enable-gpu','--ignore-gpu-blocklist'],
  swiftshader:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']}[arg.gpu]
if(!flags)throw Error('--gpu must be vulkan or swiftshader')
// Headless only, and no display variables: nothing may reach the operator's screen.
const browser=await chromium.launch({...process.env.CHROME?{executablePath:process.env.CHROME}:{channel:'chromium'},headless:true,
  args:['--no-sandbox','--headless=new',...flags],env:{...process.env,DISPLAY:'',WAYLAND_DISPLAY:''}})
const labelsFile=join(out,'labels.jsonl')
await writeFile(labelsFile,'')
const times=[],stamps=[]
let rendererName,params
async function worker(j){
  const page=await browser.newPage({viewport:{width:900,height:700}})
  page.setDefaultTimeout(600000)
  page.on('pageerror',e=>console.error(`[job ${j}] pageerror`,e.message))
  await page.goto(url+'editor.html')
  await page.waitForFunction(()=>window.humanoit&&!window.humanoit.loading&&document.querySelector('.viewport'),null,{timeout:600000})
  const info=await page.evaluate(async a=>(await import('/scripts/synth/page.js')).setup(a),{size,ids:vertices.ids,draws:+arg.draws})
  rendererName=info.renderer;params=info.params
  for(let k=j;k<count;k+=jobs){
    const seed=list?list[k]:first+k
    const r=await page.evaluate(async a=>(await import('/scripts/synth/page.js')).render(a.seed,a.opts),
      {seed,opts:{overlay:k<check,check:k<check,labelShift:+arg['label-shift']}})
    await writeFile(join(out,'img',seed+'.jpg'),Buffer.from(r.image,'base64'))
    if(r.overlay)await writeFile(join(out,'overlay',seed+'.png'),Buffer.from(r.overlay,'base64'))
    await appendFile(labelsFile,JSON.stringify({seed,spec:r.spec,camera:r.camera,labels:r.labels,residual:r.residual,pixel:r.pixel,ms:r.ms})+'\n')
    times.push(r.ms);stamps.push(performance.now())
    if(stamps.length%50===0)console.error(`${stamps.length}/${count}`)
  }
  await page.close()
}
const t0=performance.now()
try{await Promise.all(Array.from({length:jobs},(_,j)=>worker(j)))}
finally{await browser.close()}
// Sustained rate: samples after the warm-up, over the time they took.
stamps.sort((a,b)=>a-b)
const w=Math.min(+arg.warmup*jobs,stamps.length-2)
const rate=(stamps.length-1-w)/((stamps.at(-1)-stamps[w])/1000)
const mean=k=>+(times.reduce((s,t)=>s+t[k],0)/times.length).toFixed(1)
const summary={renderer:rendererName,gpu:arg.gpu,jobs,size,count:stamps.length,draws:+arg.draws,
  sustainedPerSecond:+rate.toFixed(2),wallSeconds:+((performance.now()-t0)/1000).toFixed(1),
  meanMs:{model:mean('model'),draw:mean('draw'),encode:mean('encode'),total:mean('total')},vertices:vertices.ids.length,params:params?.length}
await writeFile(join(out,'summary.json'),JSON.stringify(summary,null,1))
console.log(JSON.stringify(summary))
