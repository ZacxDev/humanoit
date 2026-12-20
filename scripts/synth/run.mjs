// Synthetic head renders with exact rig-vertex labels.
//
//   HUMANOIT_URL=http://127.0.0.1:5884/ CHROME=/path/to/chromium \
//     node scripts/synth/run.mjs --out /tmp/synth/run1 --count 500 --jobs 2 --size 384 \
//       [--gpu vulkan|swiftshader] [--hdri DIR --split train|heldout] [--shards] \
//       [--check 12] [--seeds 3,17,40] [--no-augment] [--specs FILE] [--nose-view 1.6 | --chin-view 1.6]
//       [--pair-expression]
//
// Needs a dev server (vite --mode backend) on HUMANOIT_URL. Each job is one
// page with its own copy of the editor. Seeds are grouped in blocks that
// share an HDRI (sample.js envIndex) and blocks are dealt round-robin, so a
// run is reproducible from (--seed, --count) whatever --jobs is.
//
// Default output: <out>/img/<seed>.jpg, <out>/labels.jsonl (one row per
// sample) and <out>/summary.json; --check N also writes overlays and
// per-label residuals for the first N seeds (<out>/overlay/<seed>.png).
// --shards: <out>/shard-NNNNN.tar (shards.js format), one per --shard-size
// consecutive seeds, written atomically when complete; a rerun skips
// finished shards. <out>/meta.jsonl gets every sample's record without the
// labels, for the distribution report.
// --specs FILE: JSON lines {seed, override} (page.js render override) for
// evaluation sweeps; the seeds come from the file, in its order.
import {chromium} from 'playwright-core'
import {mkdir,writeFile,readFile,appendFile,rename,readdir} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {parseArgs} from 'node:util'
import {sampleMembers,writeTar} from './shards.js'
import {pairLighting,blankReason} from './sample.js'

const {values:arg}=parseArgs({options:{out:{type:'string',default:'/tmp/synth/run'},count:{type:'string',default:'100'},
  jobs:{type:'string',default:'1'},size:{type:'string',default:'384'},gpu:{type:'string',default:'vulkan'},
  seed:{type:'string',default:'1'},check:{type:'string',default:'0'},draws:{type:'string',default:'1'},warmup:{type:'string',default:'5'},
  'label-shift':{type:'string',default:'0'},seeds:{type:'string'},hdri:{type:'string'},split:{type:'string',default:'train'},
  shards:{type:'boolean',default:false},'shard-size':{type:'string',default:'1000'},'no-augment':{type:'boolean',default:false},
  'no-hands':{type:'boolean',default:false},specs:{type:'string'},'nose-view':{type:'string'},'chin-view':{type:'string'},block:{type:'string',default:'8'},recycle:{type:'string',default:'4000'},
  'pair-expression':{type:'boolean',default:false},'pair-lighting':{type:'boolean',default:false}}})
// --pair-expression (P2e): every seed is rendered twice, member 0 neutral and
// member 1 smiling (page.js render pair), same identity, camera and realism,
// sensor noise seeded by the key. Sample key = 2*seed + member; a pair is
// written only when both members rendered (a failed member drops the pair).
// --pair-lighting (P3d): member 0 = the seed's P1 sample, member 1 = the same spec under sample.js pairLighting
// (another lighting, mood and degradation); labels are identical, sensor noise seeded by the key.
const lightPairs=arg['pair-lighting']
if(lightPairs&&arg['pair-expression'])throw Error('--pair-lighting and --pair-expression are exclusive')
const pairs=arg['pair-expression']||lightPairs
if(pairs&&arg.specs)throw Error('pair modes and --specs are exclusive')
const url=(process.env.HUMANOIT_URL||'http://127.0.0.1:5884/').replace(/\/?$/,'/')
const overrides=new Map()
if(arg.specs)for(const line of (await readFile(arg.specs,'utf8')).split('\n').filter(Boolean)){
  const {seed,override}=JSON.parse(line)
  if(overrides.has(seed))throw Error('Duplicate seed in --specs: '+seed)
  overrides.set(seed,override)
}
const list=arg.specs?[...overrides.keys()]:arg.seeds?.split(',').map(Number)
const out=resolve(arg.out),jobs=Math.max(1,+arg.jobs),size=+arg.size,check=+arg.check,first=+arg.seed
const shardSize=+arg['shard-size'],block=+arg.block,recycle=+arg.recycle
let seeds=list??Array.from({length:+arg.count},(_,k)=>first+k)
await mkdir(arg.shards?out:join(out,'img'),{recursive:true})
if(check)await mkdir(join(out,'overlay'),{recursive:true})
const vertices=JSON.parse(await readFile(new URL('./vertices.json',import.meta.url),'utf8'))
// --nose-view MARGIN / --chin-view MARGIN: render the native nose (P2c) or
// chin (P2d) view (page.js noseCamera): crop framing (1.45 x outer-canthus
// distance, centred between nasion and subnasale, or on the chin vertex) times MARGIN.
const vi=k=>vertices.ids.indexOf(vertices.named[k])
if(arg['nose-view']&&arg['chin-view'])throw Error('--nose-view and --chin-view are exclusive')
const noseView=arg['nose-view']||arg['chin-view']?{centre:arg['nose-view']?[vi('nasion'),vi('noseBase')]:[vi('chin')],
  ex0:vi('eyeOuter'),ex1:vertices.mirror[vi('eyeOuter')],side:1.45,margin:+(arg['nose-view']||arg['chin-view'])}:null
const gestures=arg['no-hands']?null:JSON.parse(await readFile(new URL('./hands.json',import.meta.url),'utf8'))
let envs=[]
if(arg.hdri){
  const manifest=JSON.parse(await readFile(join(arg.hdri,'manifest.json'),'utf8'))
  envs=manifest.filter(m=>m.split===arg.split).map(m=>({id:m.id,url:'/__hdri/'+m.file,path:join(resolve(arg.hdri),m.file)}))
  if(!envs.length)throw Error('No HDRIs in split '+arg.split)
}
const flags={vulkan:['--use-angle=vulkan','--enable-features=Vulkan','--enable-gpu','--ignore-gpu-blocklist'],
  swiftshader:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']}[arg.gpu]
if(!flags)throw Error('--gpu must be vulkan or swiftshader')

// Shards: which are already complete, and how many seeds each expects.
const shardOf=seed=>Math.floor((seed-first)/shardSize)
const shardName=i=>`shard-${String(i).padStart(5,'0')}.tar`
const expected=new Map(),open=new Map(),failed=[]
if(arg.shards){
  const done=new Set((await readdir(out)).filter(f=>/^shard-\d+\.tar$/.test(f)).map(f=>+f.slice(6,11)))
  seeds=seeds.filter(s=>!done.has(shardOf(s)))
  for(const s of seeds)expected.set(shardOf(s),(expected.get(shardOf(s))||0)+1)
  if(done.size)console.error(`resume: ${done.size} shards complete, ${seeds.length} seeds left`)
}
async function addToShard(seed,members){
  const i=shardOf(seed)
  if(!open.has(i))open.set(i,new Map())
  const shard=open.get(i)
  if(members)shard.set(seed,members)
  else shard.set(seed,null)
  if(shard.size<expected.get(i))return
  open.delete(i)
  const all=[...shard.entries()].filter(([,m])=>m).sort((a,b)=>a[0]-b[0]).flatMap(([,m])=>m)
  const path=join(out,shardName(i))
  await writeFile(path+'.tmp',writeTar(all))
  await rename(path+'.tmp',path)
}

// Blocks of seeds sharing an HDRI, dealt round-robin.
const blocks=[]
for(const s of seeds){
  const b=Math.floor(s/block)
  if(blocks.length&&blocks.at(-1).key===b)blocks.at(-1).seeds.push(s)
  else blocks.push({key:b,seeds:[s]})
}
const count=seeds.length

// Headless only, and no display variables: nothing may reach the operator's screen.
const browser=await chromium.launch({...process.env.CHROME?{executablePath:process.env.CHROME}:{channel:'chromium'},headless:true,
  args:['--no-sandbox','--headless=new',...flags],env:{...process.env,DISPLAY:'',WAYLAND_DISPLAY:''}})
const labelsFile=join(out,'labels.jsonl'),metaFile=join(out,'meta.jsonl')
if(!arg.shards)await writeFile(labelsFile,'')
const times=[],stamps=[]
let rendererName,params
async function openPage(j){
  const page=await browser.newPage({viewport:{width:900,height:700}})
  page.setDefaultTimeout(600000)
  page.on('pageerror',e=>console.error(`[job ${j}] pageerror`,e.message))
  const byUrl=new Map(envs.map(e=>[e.url,e.path]))
  await page.route('**/__hdri/**',r=>{
    const path=byUrl.get(new URL(r.request().url()).pathname)
    return path?r.fulfill({path,contentType:'application/octet-stream'}):r.fulfill({status:404})
  })
  await page.goto(url+'editor.html')
  await page.waitForFunction(()=>window.humanoit&&!window.humanoit.loading&&document.querySelector('.viewport'),null,{timeout:600000})
  const info=await page.evaluate(async a=>(await import('/scripts/synth/page.js')).setup(a),
    {size,ids:vertices.ids,regions:vertices.region,draws:+arg.draws,envs:envs.map(({id,url})=>({id,url})),gestures})
  rendererName=info.renderer;params=info.params
  return page
}
async function worker(j){
  let page=await openPage(j),rendered=0,k=0
  for(let b=j;b<blocks.length;b+=jobs)for(const seed of blocks[b].seeds){
    const index=check?seeds.indexOf(seed):Infinity
    const rs=[]
    for(const member of pairs?[0,1]:[null]){
      const key=pairs?2*seed+member:seed
      const opts={overlay:index<check,check:index<check,labelShift:+arg['label-shift'],augment:!arg['no-augment'],
        override:lightPairs?(member?pairLighting(seed):null):overrides.get(seed)??null,noseView,
        pair:lightPairs?null:member,noiseSeed:pairs?key:null}
      if(rendered>=recycle){await page.close();page=await openPage(j);rendered=0}
      let r
      for(let attempt=0;attempt<2&&!r;attempt++){
        try{
          r=await page.evaluate(async a=>(await import('/scripts/synth/page.js')).render(a.seed,a.opts),{seed,opts})
          // A blank frame (degraded GPU context) still has valid labels: no visible skin or no metered face light.
          const blank=blankReason(r.measure)
          if(blank)throw Error('blank render: '+blank)
        }
        catch(e){
          r=undefined // a render that failed a check must not survive into the shard
          console.error(`[job ${j}] seed ${seed} member ${member} attempt ${attempt}: ${e.message.slice(0,300)}`)
          await page.close().catch(()=>{});page=await openPage(j);rendered=0
        }
      }
      rendered++
      if(!r)break
      rs.push([key,member,r])
    }
    k++
    if(rs.length<(pairs?2:1)){failed.push(seed);if(arg.shards)await addToShard(seed,null);continue}
    const shardMembers=[]
    for(const [key,member,r] of rs){
      const record={seed,...pairs?{key,pair:member,...lightPairs?{pairing:'lighting'}:{}}:{},spec:r.spec,realism:r.realism,camera:r.camera,measure:r.measure,vertices:vertices.ids.length,size}
      const jpeg=Buffer.from(r.image,'base64')
      if(arg.shards){
        await appendFile(metaFile,JSON.stringify({...record,camera:undefined,ms:r.ms})+'\n')
        shardMembers.push(...sampleMembers({seed:key,jpeg,labels:r.labels,width:size,height:size,meta:record}))
      }else{
        await writeFile(join(out,'img',key+'.jpg'),jpeg)
        await appendFile(labelsFile,JSON.stringify({...record,labels:r.labels,residual:r.residual,pixel:r.pixel,ms:r.ms})+'\n')
      }
      if(r.overlay)await writeFile(join(out,'overlay',key+'.png'),Buffer.from(r.overlay,'base64'))
      times.push(r.ms);stamps.push(performance.now())
      if(stamps.length%500===0){
        const n=stamps.length,w=Math.max(0,n-500),rate=(n-1-w)/((stamps[n-1]-stamps[w])/1000)
        console.error(`${n}/${count*(pairs?2:1)} ${rate.toFixed(1)}/s`)
      }
    }
    if(arg.shards)await addToShard(seed,shardMembers)
  }
  await page.close()
}
const t0=performance.now()
try{await Promise.all(Array.from({length:jobs},(_,j)=>worker(j)))}
finally{await browser.close()}
if(open.size)console.error(`incomplete shards left open: ${[...open.keys()].join(',')}`)
// Sustained rate: samples after the warm-up, over the time they took.
stamps.sort((a,b)=>a-b)
const w=Math.min(+arg.warmup*jobs,stamps.length-2)
const rate=(stamps.length-1-w)/((stamps.at(-1)-stamps[w])/1000)
const mean=k=>+(times.reduce((s,t)=>s+t[k],0)/times.length).toFixed(1)
const summary={renderer:rendererName,gpu:arg.gpu,jobs,size,count:stamps.length,failed,draws:+arg.draws,split:arg.split,envs:envs.length,
  augment:!arg['no-augment'],hands:!!gestures,pairs,sustainedPerSecond:+rate.toFixed(2),wallSeconds:+((performance.now()-t0)/1000).toFixed(1),
  meanMs:{model:mean('model'),draw:mean('draw'),encode:mean('encode'),total:mean('total')},vertices:vertices.ids.length,params:params?.length}
await writeFile(join(out,arg.shards?`summary-${Date.now()}.json`:'summary.json'),JSON.stringify(summary,null,1))
console.log(JSON.stringify(summary))
