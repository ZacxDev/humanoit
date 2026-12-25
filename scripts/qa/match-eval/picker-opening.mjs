// Local Playwright exercise. Each input gets an ephemeral, offline browser page.
import {chromium} from 'playwright-core'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {buffer} from 'node:stream/consumers'
import assert from 'node:assert/strict'
import {GPU_ARGS,rendererProblem} from './renderer.mjs'

process.umask(0o077)
const [out,images]=process.argv.slice(2)
const single=images==='-'
if(!images)throw Error('picker-opening.mjs NEW_OUTPUT IMAGE_DIR|-')
await mkdir(out,{mode:0o700})
const browser=await chromium.launch({executablePath:process.env.CHROME,args:GPU_ARGS})
const results=[]
try{
  const keys=single?['local']:['smilefreck','bursche','m_b02','c307']
  for(const [i,key] of keys.entries()){
    const photo=single?await buffer(process.stdin):await readFile(join(images,key+'.jpg'))
    const page=await browser.newPage({viewport:{width:1350,height:900},serviceWorkers:'block'})
    const url='http://127.0.0.1:5899'
    await page.route('**/*',r=>new URL(r.request().url()).origin===url?r.continue():r.abort())
    await page.goto(url+'/editor.html')
    await page.waitForFunction(()=>window.humanoit&&!window.humanoit.loading&&document.querySelector('.viewport'),null,{timeout:120000})
    const renderer=await page.evaluate(()=>{
      const gl=window.humanoit.stage.renderer.getContext()
      return gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL)
    })
    assert(!rendererProblem('gpu',renderer),renderer)
    await page.exposeFunction('snapshotPanel',()=>page.screenshot({path:join(out,key+'-panel.png')}).then(()=>true))
    const result=await page.evaluate(async({bytes,single,first})=>{
      const ctx=window.humanoit,picker=ctx.dom.mouthPicker
      const {capture}=await import('/src/app/photo.js')
      const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))
      const cell=id=>picker.root.querySelector('[data-family="'+id+'"]')
      const check=(ok,message)=>{if(!ok)throw Error(message)}
      let info
      const offer=picker.offer
      picker.offer=x=>{info=x;offer(x)}
      const transfer=new DataTransfer()
      transfer.items.add(new File([new Uint8Array(bytes)],'source.jpg',{type:'image/jpeg'}))
      document.querySelector('.viewport').dispatchEvent(new DragEvent('drop',{dataTransfer:transfer,bubbles:true,cancelable:true}))
      for(let i=0;i<3600&&(!info||ctx.loading);i++)await delay(100)
      check(info&&!ctx.loading,'No completed match')
      await delay(500)
      async function saved(){
        if(single)return ''
        const hash=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).join('.')
        await ctx.save()
        const row=ctx.saved.find(r=>r.id===ctx.saveId)
        const png=await capture(ctx,{size:0,transparent:false})
        return await hash(new TextEncoder().encode(JSON.stringify(row.state)))+'-'+await hash(await png.arrayBuffer())
      }
      const timings={},original=JSON.stringify(ctx.s.head)
      const start=await saved()
      const stable=start===await saved()
      for(const active of single?[true]:first?[true,false]:[false,true]){
        offer(active?info:{...info,opening:null})
        const begin=performance.now(),times={}
        const observer=new MutationObserver(()=>{
          for(const id of ['matched','bite','opening']){
            const b=cell(id)
            if(b&&!b.disabled)times[id]??=performance.now()-begin
          }
          if([...picker.root.querySelectorAll('.mp-choice')].filter(b=>b.dataset.family!=='opening')
            .every(b=>b.matches('.ready,.unavailable')))times.seven??=performance.now()-begin
        })
        observer.observe(picker.root,{attributes:true,childList:true,subtree:true})
        await picker.expand()
        observer.disconnect()
        times.total=performance.now()-begin
        timings[active?'active':'control']=times
        check(JSON.stringify(ctx.s.head)===original,'Preparation changed head')
        check(cell('matched').getAttribute('aria-pressed')==='true','Lost Matched')
        if(!active)check(!cell('opening'),'Unexpected option')
        if(active&&cell('opening')){
          cell('opening').click()
          check(JSON.stringify(ctx.s.head)===original,'Preview leaked')
          const imgs=[...picker.root.querySelectorAll('.mp-comparison img')]
          await Promise.all(imgs.map(im=>im.decode()))
          await window.snapshotPanel()
          const source=await createImageBitmap(transfer.files[0])
          const canvas=Object.assign(document.createElement('canvas'),{width:1500,height:650})
          const g=canvas.getContext('2d')
          g.fillStyle='#242630';g.fillRect(0,0,1500,650)
          g.fillStyle='white';g.font='22px sans-serif'
          for(const [i,img] of [source,...imgs].entries()){
            const w=img.naturalWidth||img.width,h=img.naturalHeight||img.height,k=Math.min(490/w,590/h)
            g.fillText(['Source','Matched','Match opening'][i],500*i+18,30)
            g.drawImage(img,500*i+(500-w*k)/2,42,w*k,h*k)
          }
          source.close()
          timings.sheet=canvas.toDataURL()
          picker.root.querySelector('.mp-cancel').click()
          check(JSON.stringify(ctx.s.head)===original,'Cancel leaked')
          const after=await saved()
          check(stable&&after===start,'Unstable repeat or Save/Capture drift')
          cell('opening').click()
          picker.root.querySelector('.mp-apply').click()
          check(cell('opening').getAttribute('aria-pressed')==='true'&&JSON.stringify(ctx.s.head)!==original,'Apply failed')
          await ctx.travel(-1)
          check(JSON.stringify(ctx.s.head)===original,'Undo failed')
        }
        picker.hide()
      }
      return timings
    },{bytes:[...photo],single,first:i%2===0})
    if(result.sheet){
      await writeFile(join(out,key+'-sheet.png'),Buffer.from(result.sheet.split(',')[1],'base64'))
      delete result.sheet
    }
    results.push({key,renderer,...result})
    console.log(key,result)
    await writeFile(join(out,'timings.json'),JSON.stringify(results,null,2))
    await page.close()
  }
}finally{await browser.close()}
if(!single){
  const median=values=>{
    const sorted=values.sort((a,b)=>a-b),n=sorted.length
    return (sorted[Math.floor(n/2)]+sorted[Math.ceil(n/2)-1])/2
  }
  for(const k of ['matched','bite','seven','total']){
    const delta=results.map(r=>r.active[k]-r.control[k])
    assert(delta.every(Number.isFinite))
    console.log(k,'median extra ms',median(delta))
  }
  assert(results[0].active.opening>0,'Expected smilefreck opening')
  assert(!results[1].active.opening,'Unexpected closed control offer')
}
