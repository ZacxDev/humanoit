// Run with the same editor and local package installation as hair-review.
import {chromium} from 'playwright-core'
import {readFile,readdir} from 'node:fs/promises'
import {join} from 'node:path'
import {GPU_ARGS,rendererProblem} from './renderer.mjs'

const dir=process.argv[2]
if(!dir||process.argv.length!==3)throw Error('Usage: hair-screen.mjs JPG_DIRECTORY')
const names=(await readdir(dir,{withFileTypes:true})).filter(f=>f.isFile()&&/\.jpe?g$/i.test(f.name)).map(f=>f.name).sort()
if(!names.length)throw Error('No JPG files in directory')
const url='http://127.0.0.1:5899'
const browser=await chromium.launch({executablePath:process.env.CHROME,args:GPU_ARGS})
try{
  for(const name of names){
    const page=await browser.newPage({serviceWorkers:'block'})
    try{
      await page.route('**/*',r=>new URL(r.request().url()).origin===url?r.continue():r.abort())
      await page.goto(url+'/editor.html')
      await page.waitForFunction(()=>window.humanoit?.stage&&!window.humanoit.loading&&document.querySelector('.viewport'),null,{timeout:240000})
      const renderer=await page.evaluate(()=>{
        const gl=window.humanoit.stage.renderer.getContext()
        return gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL)
      })
      const problem=rendererProblem('gpu',renderer)
      if(problem)throw Error(problem)
      const bytes=await readFile(join(dir,name))
      const result=await page.evaluate(async bytes=>{
        const {matchImage,defaults}=await import('/src/app/match-image/index.js')
        const {hairStatus}=await import('/scripts/qa/match-eval/hair-status.js')
        const ctx=window.humanoit,notify=ctx.notify
        let found,notice
        ctx.notify=(...args)=>{notice=String(args[0]);return notify.apply(ctx,args)}
        const file=new File([new Uint8Array(bytes)],'source.jpg',{type:'image/jpeg'})
        const run=await matchImage(ctx,file,{...defaults,detect:async image=>(found=await defaults.detect(image))})
        return hairStatus(run,found,ctx.stage.figure.studio?.asset,notice)
      },[...bytes])
      console.log(JSON.stringify({name,...result}))
    }finally{await page.close()}
  }
}finally{await browser.close()}
