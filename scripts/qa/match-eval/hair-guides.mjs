// Public development-only range test. No project import or library storage.
import {chromium} from 'playwright-core'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {chromiumArgs,rendererProblem} from './renderer.mjs'

process.umask(0o077)
const out=process.argv[2],mode=process.argv.includes('--software')?'software':'gpu'
const keys=['teenboy','bonanni']
const selected=process.argv.includes('--one')?[process.argv.at(-1)]:keys
if(!out||out.startsWith('-')||!selected.every(key=>keys.includes(key)))
  throw Error('hair-guides.mjs NEW_OUTPUT [--software] [--one teenboy|bonanni]')
await mkdir(out)
const browser=await chromium.launch({executablePath:process.env.CHROME,args:chromiumArgs(mode)})
try{
  const url='http://127.0.0.1:5899'
  const page=await browser.newPage({serviceWorkers:'block'})
  await page.route('**/*',r=>new URL(r.request().url()).origin===url?r.continue():r.abort())
  await page.goto(url+'/editor.html')
  await page.waitForFunction(()=>window.humanoit?.stage&&!window.humanoit.loading&&document.querySelector('.viewport'),null,{timeout:240000})
  const renderer=await page.evaluate(()=>{
    const gl=window.humanoit.stage.renderer.getContext()
    return gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL)
  })
  console.log(renderer)
  const problem=rendererProblem(mode,renderer)
  if(problem)throw Error(problem)
  await page.exposeFunction('saveStudy',async(name,data)=>{
    if(!/^(teenboy|bonanni)(-(Base|Crown|Fringe|Sides))?$/.test(name))throw Error('Unknown study frame')
    console.log(name)
    await writeFile(join(out,name+'.png'),Buffer.from(data.split(',')[1],'base64'))
  })
  for(const key of selected){
    const bytes=await readFile('/tmp/hd-eval/img/'+key+'.jpg')
    console.log(key,await page.evaluate(async({key,bytes,mode})=>{
      const ctx=window.humanoit
      const {detect,segmentHair}=await import('/src/app/auto-align/detect.js')
      const {scanHair}=await import('/src/app/match-image/hair-draft.js')
      const {designHair,finishDesign}=await import('/src/hair-studio/design/fit.js')
      const {authorHair}=await import('/src/hair-studio/author.js')
      const {encodeAsset}=await import('/src/hair-studio/import.js')
      const {probeView}=await import('/src/app/auto-align/probe-view.js')
      const T=await import('/node_modules/three/build/three.module.js')
      const image=await createImageBitmap(new Blob([new Uint8Array(bytes)]))
      const face=await detect(image,true)
      const {spec,warnings}=scanHair(await segmentHair(image),face.points,face.photo)
      const {renderer,figure,scene}=ctx.stage
      const quick=mode==='software',w=quick?256:400,h=w*1.5,make=(width,height)=>Object.assign(document.createElement('canvas'),{width,height})
      const strip=make(5*w,h+40),g=strip.getContext('2d')
      g.fillStyle='#25272b';g.fillRect(0,0,strip.width,strip.height)
      g.font='20px sans-serif';g.fillStyle='white';g.fillText(key,12,27)
      const k=Math.min(w/image.width,h/image.height)
      g.drawImage(image,(w-k*image.width)/2,40+(h-k*image.height)/2,k*image.width,k*image.height)
      image.close()
      const view=probeView(ctx,ctx.model,null,w,h)
      view.zoom*=.45
      view.position.y-=.095
      view.updateProjectionMatrix()
      view.updateMatrixWorld()
      const base={family:'layers',seed:17,lift:3,wave:0,ends:spec.ends??[-225,-225],
        color:spec.color,accent:spec.accent,rootColor:spec.rootColor}
      const variants={Base:{},Crown:{lift:39},Fringe:{fringe:'wispy'},Sides:{wave:26,period:152,cheek:17,tuck:'both'}}
      const target=new T.WebGLRenderTarget(w,h,{colorSpace:T.SRGBColorSpace,samples:quick?0:4})
      if(quick)renderer.shadowMap.enabled=false
      const prev=renderer.getRenderTarget(),before=JSON.stringify(ctx.s)
      const times={}
      try{
        for(const [i,[label,params]] of Object.entries(variants).entries()){
          const t=performance.now(),design={...base,...params}
          const {data,groom,color}=authorHair(designHair(design).recipe)
          finishDesign(groom,design)
          figure.studio.attach(label,encodeAsset(data))
          const look={...ctx.s.look,hair:'studio',head:'none',showHair:true,groom,hairColor:color}
          renderer.setRenderTarget(target)
          for(let j=0;j<(quick?1:2);j++){
            figure.update(ctx.model,look)
            renderer.shadowMap.needsUpdate=true
            renderer.clear()
            renderer.render(scene,view)
          }
          const pixels=new Uint8Array(w*h*4)
          renderer.readRenderTargetPixels(target,0,0,w,h,pixels)
          renderer.setRenderTarget(prev)
          const canvas=make(w,h),c=canvas.getContext('2d'),frame=c.createImageData(w,h)
          for(let y=0;y<h;y++)frame.data.set(pixels.subarray(y*w*4,(y+1)*w*4),(h-1-y)*w*4)
          c.putImageData(frame,0,0)
          times[label]=Math.round(performance.now()-t)
          if(quick)await window.saveStudy(key+'-'+label,canvas.toDataURL())
          g.fillText(label,(i+1)*w+12,27)
          g.drawImage(canvas,(i+1)*w,40)
        }
      }finally{
        renderer.setRenderTarget(prev)
        target.dispose()
        figure.studio.attach(null,null)
        figure.update(ctx.model,ctx.s.look)
        renderer.shadowMap.needsUpdate=true
      }
      if(JSON.stringify(ctx.s)!==before)throw Error('Project changed')
      await window.saveStudy(key,strip.toDataURL())
      return {base,warnings,times}
    },{key,mode,bytes:[...bytes]}))
  }
}finally{await browser.close()}
