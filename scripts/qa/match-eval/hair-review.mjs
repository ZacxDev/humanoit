// Fixed development roster. Study inputs and renders stay outside Git.
import {chromium} from 'playwright-core'
import {mkdir,writeFile,readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {chromiumArgs,rendererProblem} from './renderer.mjs'

process.umask(0o077)
const [out,path,arm]=process.argv.slice(2)
if(!['stock','fit','quick'].includes(arm))throw Error('hair-review.mjs NEW_OUTPUT CONTROLS stock|fit|quick')
const controls=JSON.parse(await readFile(path))
if(controls.length!==12)throw Error('Expected 12 recipes')
await mkdir(out)
const mode=arm==='quick'?'software':'gpu'
const browser=await chromium.launch({executablePath:process.env.CHROME,args:chromiumArgs(mode)})
async function editor(){
  const url='http://127.0.0.1:5899'
  const p=await browser.newPage({serviceWorkers:'block'})
  await p.route('**/*',r=>new URL(r.request().url()).origin===url?r.continue():r.abort())
  await p.goto(url+'/editor.html')
  await p.waitForFunction(()=>window.humanoit?.stage&&!window.humanoit.loading&&document.querySelector('.viewport'),null,{timeout:240000})
  const renderer=await p.evaluate(()=>{
    const gl=window.humanoit.stage.renderer.getContext()
    return gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL)
  })
  const problem=rendererProblem(mode,renderer)
  if(problem)throw Error(problem)
  return p
}
async function save(name,{report,png}){
  await writeFile(join(out,name+'.json'),JSON.stringify(report,null,2))
  if(png)await writeFile(join(out,name+'.png'),Buffer.from(png.split(',')[1],'base64'))
  console.log(name,report.resetExact,report.samples[0]?.deepest,report.samples[0]?.worst)
}
try{
  const stock=arm!=='fit'&&await editor()
  for(const [i,[kind,params]] of controls.entries()){
    const id='h_'+String(i+1).padStart(2,'0')
    if(stock){
      for(const key of ['neutral','lena','orion','mira','kai','noa','ari']){
        const result=await stock.evaluate(async({key,kind,params,quick})=>{
          const {study}=await import('/scripts/qa/match-eval/hair-shape.js')
          return study(window.humanoit,key,kind,quick,{params,checkOnly:quick&&key!=='lena'})
        },{key,kind,params,quick:arm==='quick'})
        await save(id+'-'+key,result)
      }
      continue
    }
    const p=await editor()
    try{
      const bytes=await readFile('/tmp/hd-hair-set/final2/'+id+'.jpg')
      const pair=await p.evaluate(async({id,bytes,kind,params})=>{
        const {matchImage}=await import('/src/app/match-image/index.js')
        const {study}=await import('/scripts/qa/match-eval/hair-shape.js')
        const ctx=window.humanoit
        const run=await matchImage(ctx,new File([new Uint8Array(bytes)],id+'.jpg',{type:'image/jpeg'}))
        const hair=run?.steps?.find(x=>x.step.region==='hair')
        const fitted=run?.steps?.some(x=>x.step.face&&x.applied)
        const baseline=hair?.applied?.path??'unchanged'
        const eligible=!!(fitted&&baseline==='draft'&&ctx.stage.figure.studio.asset)
        const status={eligible,baseline,faceFit:!!fitted,reason:!run?'No committed match':hair?.applied?.why??hair?.skipped??null}
        const original=JSON.stringify(ctx.s)
        const matched=study(ctx,id,kind,false,{fitted:true,matched:true})
        const groom=study(ctx,id,kind,false,{fitted:true,params})
        if(JSON.stringify(ctx.s)!==original)throw Error('Project changed during comparison')
        return {matched,groom,status}
      },{id,bytes:[...bytes],kind,params})
      await writeFile(join(out,id+'-status.json'),JSON.stringify(pair.status))
      for(const name of ['matched','groom'])await save(id+'-'+name,pair[name])
    }finally{await p.close()}
  }
}finally{await browser.close()}
