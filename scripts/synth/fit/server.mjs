// Render server for the P3 nose fitter: one headless Chromium page with the
// editor, scripts/synth/page.js set up at --size, and scripts/synth/fit/page.js.
// JSON lines on stdin {id, fn, args} -> JSON lines on stdout {id, result} or
// {id, error}; fn is an export of fit/page.js (views, guard, check, product).
//
//   HUMANOIT_URL=http://127.0.0.1:5884/ CHROME=... node scripts/synth/fit/server.mjs \
//     --size 512 --hdri /tmp/hd-nose-synth/p1/hdri --split train [--gpu vulkan|swiftshader]
//
// Headless only, no display variables. Candidate renders use the --split
// HDRIs (the fitter's canonical lighting comes from realismSeed).
import {chromium} from 'playwright-core'
import {readFile} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {parseArgs} from 'node:util'
import {createInterface} from 'node:readline'

const {values:arg}=parseArgs({options:{size:{type:'string',default:'512'},hdri:{type:'string'},split:{type:'string',default:'train'},
  gpu:{type:'string',default:'vulkan'}}})
const url=(process.env.HUMANOIT_URL||'http://127.0.0.1:5884/').replace(/\/?$/,'/')
const vertices=JSON.parse(await readFile(new URL('../vertices.json',import.meta.url),'utf8'))
let envs=[]
if(arg.hdri){
  const manifest=JSON.parse(await readFile(join(arg.hdri,'manifest.json'),'utf8'))
  envs=manifest.filter(m=>m.split===arg.split).map(m=>({id:m.id,url:'/__hdri/'+m.file,path:join(resolve(arg.hdri),m.file)}))
}
const flags={vulkan:['--use-angle=vulkan','--enable-features=Vulkan','--enable-gpu','--ignore-gpu-blocklist'],
  swiftshader:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']}[arg.gpu]
const browser=await chromium.launch({...process.env.CHROME?{executablePath:process.env.CHROME}:{channel:'chromium'},headless:true,
  args:['--no-sandbox','--headless=new',...flags],env:{...process.env,DISPLAY:'',WAYLAND_DISPLAY:''}})
const page=await browser.newPage({viewport:{width:900,height:700}})
page.setDefaultTimeout(900000)
page.on('pageerror',e=>console.error('pageerror',e.message))
const byUrl=new Map(envs.map(e=>[e.url,e.path]))
await page.route('**/__hdri/**',r=>{
  const path=byUrl.get(new URL(r.request().url()).pathname)
  return path?r.fulfill({path,contentType:'application/octet-stream'}):r.fulfill({status:404})
})
await page.goto(url+'editor.html')
await page.waitForFunction(()=>window.humanoit&&!window.humanoit.loading&&document.querySelector('.viewport'),null,{timeout:900000})
const info=await page.evaluate(async a=>{
  const r=await (await import('/scripts/synth/page.js')).setup(a.setup)
  const f=(await import('/scripts/synth/fit/page.js')).init(a.init)
  return {renderer:r.renderer,params:r.params.length,fit:f}
},{setup:{size:+arg.size,ids:vertices.ids,regions:vertices.region,envs:envs.map(({id,url})=>({id,url})),gestures:null},
  init:{named:vertices.named,mirror:vertices.mirror,ids:vertices.ids}})
process.stdout.write(JSON.stringify({ready:true,...info,envs:envs.length,size:+arg.size})+'\n')

const rl=createInterface({input:process.stdin})
let chain=Promise.resolve()
rl.on('line',line=>{
  if(!line.trim())return
  chain=chain.then(async()=>{
    const {id,fn,args}=JSON.parse(line)
    try{
      const result=await page.evaluate(async a=>(await import('/scripts/synth/fit/page.js'))[a.fn](a.args),{fn,args})
      process.stdout.write(JSON.stringify({id,result})+'\n')
    }catch(e){process.stdout.write(JSON.stringify({id,error:String(e?.message||e).slice(0,2000)})+'\n')}
  })
})
rl.on('close',()=>chain.then(()=>browser.close()))
