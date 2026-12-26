import {chromium} from 'playwright-core'
import {readFile,mkdir} from 'node:fs/promises'
import {join} from 'node:path'
import {GPU_ARGS,rendererProblem} from './renderer.mjs'
import {saveReplay,describe} from './light-rejections.mjs'
import {openWithRetry,publish} from './light-resume.mjs'
import {targets,validate,hash,replayModule} from './light-replay.mjs'

process.umask(0o077)
const [archive,out,only]=process.argv.slice(2)
if(!out)throw Error('light-stills.mjs ARCHIVE OUT')
await mkdir(out,{recursive:true})
const roster=await targets(archive)
const diagnostic=only&&roster.find(r=>r.key===only)
if(only&&!diagnostic)throw Error('Unknown frozen key')
const origin='http://127.0.0.1:5899'
const browser=await chromium.launch({executablePath:process.env.CHROME,args:GPU_ARGS})
let firstGrid
async function replay(row,tag){
  const control=tag?.startsWith('control')
  const path=join(out,row.key+'.json')
  const prior=tag?undefined:await readFile(path,'utf8').catch(e=>{if(e.code!=='ENOENT')throw e})
  if(prior!==undefined){
    validate(row,JSON.parse(prior))
    console.log('resume',row.key)
    return
  }
  const bytes=await readFile(join('/tmp/hd-eval/img',row.file))
  if(hash(bytes)!==row.source)throw Error('Source mismatch '+row.key)
  const page=await openWithRetry(async()=>{
    const p=await browser.newPage({viewport:{width:1200,height:900},serviceWorkers:'block'})
    try{
      await p.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort())
      if(!control)await p.route(u=>u.pathname==='/scripts/qa/match-eval/light-page.js',async route=>{
        const response=await route.fetch()
        const body=replayModule(await response.text())
        await route.fulfill({response,body})
      })
      await p.goto(origin+'/editor.html',{timeout:240000})
      await p.waitForFunction(()=>window.humanoit?.stage&&!window.humanoit.loading&&document.querySelector('.viewport'),null,{timeout:240000})
      return p
    }catch(e){await p.close().catch(()=>{});throw e}
  })
  try{
    const renderer=await page.evaluate(()=>{
      const gl=window.humanoit.stage.renderer.getContext()
      return gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL)
    })
    if(rendererProblem('gpu',renderer)||renderer!==row.renderer)throw Error('Renderer mismatch '+renderer)
    const result=await page.evaluate(async({bytes,crop,selected,firstGrid,control})=>{
      const {evaluateLight}=await import('/scripts/qa/match-eval/light-page.js')
      if(!control){
        window.archivedLighting=selected
        window.firstGrid=firstGrid
      }
      return evaluateLight({bytes,crop,mode:'study'})
    },{bytes:[...bytes],crop:row.crop,selected:row.selected,firstGrid,control})
    const card={...result,key:row.key,source:row.source,renderer,sha:row.sha}
    const record=await saveReplay(out,row,card,tag)
    if(!tag)console.log('verified',row.key)
    else{
      firstGrid??=card.trace?.grid
      console.log(tag,record.reason??'within tolerance',record.changed)
      return record
    }
  }finally{await page.close()}
}
try{
  if(!diagnostic){
    for(const row of roster)await replay(row)
  }else{
    // Three independent pages per path, alternating which path starts.
    const runs={replay:[],control:[]}
    for(const tag of ['replay1','control1','control2','replay2','replay3','control3']){
      const r=await replay(diagnostic,tag)
      const arm=tag.slice(0,-1)
      runs[arm].push(r)
    }
    const detail=r=>{
      const t=r.replay.trace
      const field=k=>t?.[k]&&hash(JSON.stringify(t[k]))
      const chin=sites=>sites.find(([id])=>id===199)?.[1]
      return {tag:r.diagnostic,error:r.reason,changed:r.changed,sameCoverage:r.sameCoverage,
        coverage:r.replay.coverage,grid:field('grid'),render:field('render'),photo:field('photo'),
        matrix:field('matrix'),rgb:t?.display,raw:t?.studio,skin:t?.skin,hair:t?.hair,
        sourceSkin:t?.sourceSkin,sourceHair:t?.sourceHair,locked199:t&&chin(t.locked),
        shifts199:t?.offsets.map(chin)}
    }
    const stats=Object.fromEntries(Object.entries(runs).map(([arm,records])=>
      [arm,{site199:describe(records),runs:records.map(detail)}]))
    await publish(join(out,'diagnosis.json'),stats)
    console.log(JSON.stringify(stats,null,2))
  }
}finally{await browser.close()}
