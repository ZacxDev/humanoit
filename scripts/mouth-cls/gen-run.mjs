// Synthetic crop generator driver. usage: node gen-run.mjs <outDir> <firstSeed> <count> [batch]
// seed k -> state STATES[k % 4]; one GPU page; rows appended to <out>/meta.jsonl, crops to <out>/crops.u8 (120*120*3 each,
// in meta order, ok rows only). Resumes: seeds already in meta.jsonl are skipped.
import {chromium} from '/home/zach/workspace/humanoit-match-nose/node_modules/playwright-core/index.mjs'
import {readFile,appendFile,mkdir} from 'node:fs/promises'
import {existsSync} from 'node:fs'
import {chromiumArgs} from '/home/zach/workspace/humanoit-mouth-cls/scripts/qa/match-eval/renderer.mjs'
const [out,first,count,batch='40']=process.argv.slice(2)
const STATES=['closed','upper','bite','open']
await mkdir(out,{recursive:true})
const metaFile=out+'/meta.jsonl',cropFile=out+'/crops.u8'
const done=new Set(existsSync(metaFile)?(await readFile(metaFile,'utf8')).split('\n').filter(Boolean).map(l=>JSON.parse(l).seed):[])
const seeds=Array.from({length:+count},(_,k)=>+first+k).filter(s=>!done.has(s))
const url=(process.env.HUMANOIT_URL||'http://127.0.0.1:5899/').replace(/\/?$/,'/')
const body=await readFile(new URL('./gen.js',import.meta.url),'utf8')
const fn=new Function('arg','return (async()=>{'+body+'})()')
const browser=await chromium.launch({executablePath:process.env.CHROME,headless:true,args:chromiumArgs('gpu')})
let page
async function open(){
  if(page)await page.close().catch(()=>{})
  page=await (await browser.newContext({viewport:{width:1200,height:900}})).newPage()
  page.setDefaultTimeout(900000)
  page.on('pageerror',e=>console.error('[pageerror]',e.message))
  await page.goto(url+'editor.html')
  await page.waitForFunction(()=>window.humanoit&&!window.humanoit.loading&&document.querySelector('.viewport'),null,{timeout:900000})
  await page.waitForTimeout(2000)
  const gl=await page.evaluate(()=>{const g=window.humanoit.stage.renderer.getContext();return g.getParameter(g.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL)})
  if(/swiftshader|llvmpipe/i.test(gl))throw Error('software renderer: '+gl)
  console.error('renderer',gl)
}
const t0=Date.now();let n=0,bad=0
try{
  await open()
  for(let i=0;i<seeds.length;i+=+batch){
    const specs=seeds.slice(i,i+ +batch).map(seed=>({seed,state:STATES[seed%4]}))
    let res
    for(let attempt=0;attempt<2&&!res;attempt++){
      try{res=await page.evaluate(`(${fn.toString()})(${JSON.stringify({specs,size:120,field:2,recipes:process.env.RECIPES||'v1',parse:!!process.env.PARSE})})`)}
      catch(e){console.error('batch failed, reopening:',e.message.slice(0,200));await open()}
    }
    if(!res)throw Error('batch failed twice at seed '+specs[0].seed)
    for(const row of res.rows){
      if(row.ok){await appendFile(cropFile,Buffer.from(row.crop,'base64'));n++}else bad++
      const {crop,...meta}=row
      await appendFile(metaFile,JSON.stringify(meta)+'\n')
    }
    const s=(Date.now()-t0)/1000
    console.error(`${i+specs.length}/${seeds.length} ok=${n} bad=${bad} ${(n/s).toFixed(2)}/s`)
  }
}finally{await browser.close()}
