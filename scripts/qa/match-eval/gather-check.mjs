// Run against a disposable editor origin only. No photos or library inputs.
import {chromium} from 'playwright-core'
import {GPU_ARGS,rendererProblem} from './renderer.mjs'
import {mkdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import assert from 'node:assert/strict'

const out=process.argv[2]
await mkdir(out,{mode:0o700})
const browser=await chromium.launch({executablePath:process.env.CHROME,args:GPU_ARGS})
const results=[]
try{
  for(const key of ['neutral','lena','orion','mira','kai','noa','ari']){
    const page=await browser.newPage({viewport:{width:1350,height:920},serviceWorkers:'block'})
    try{
      const url='http://127.0.0.1:5899'
      await page.route('**/*',r=>new URL(r.request().url()).origin===url?r.continue():r.abort())
      await page.goto(url+'/editor.html')
      await page.waitForFunction(()=>window.humanoit?.stage&&!window.humanoit.loading&&document.querySelector('.viewport'),null,{timeout:240000})
      const renderer=await page.evaluate(()=>{
        const gl=window.humanoit.stage.renderer.getContext()
        return gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL)
      })
      assert(!rendererProblem('gpu',renderer),renderer)
      await page.exposeFunction('panelShot',()=>page.screenshot({path:join(out,key+'.png')}).then(()=>true))
      const result=await page.evaluate(async key=>{
        const c=window.humanoit
        const {faceSettings}=await import('/src/head/catalog.js')
        const {capture}=await import('/src/app/photo.js')
        const {getAsset,saveAsset,assetId,normalizeProject}=await import('/src/app/storage.js')
        const {researchHair,includeHairNotice}=await import('/src/hair-studio/export-terms.js')
        const {simulate,shakeForce,dt}=await import('/src/hair-studio/dynamics.js')
        const sleep=ms=>new Promise(r=>setTimeout(r,ms))
        const check=(v,msg)=>{if(!v)throw Error(key+' '+msg)}
        const wait=async f=>{
          for(let i=0;i<1000;i++){if(f())return;await sleep(20)}
          throw Error('Timeout '+String(f)+' '+document.querySelector('.gather-shelf')?.innerText)
        }
        const q=s=>document.querySelector(s)
        const tile=id=>q('[data-gather="'+id+'"]')
        const launch=()=>q('[data-gathers],.gather-shelf > button')
        const set=(name,value)=>{
          const input=q('.gather-shelf [aria-label="'+name+'"]')
          input.value=value
          input.dispatchEvent(new Event(input.tagName==='SELECT'?'change':'input'))
        }
        const ready=()=>document.querySelectorAll('[data-gather]:enabled').length
        const snapshot=async()=>{
          await c.save()
          const row=c.saved.find(x=>x.id===c.saveId)
          const png=await capture(c,{size:0,transparent:false})
          return {state:await assetId(new TextEncoder().encode(JSON.stringify(row.state))),image:await assetId(await png.arrayBuffer())}
        }
        const state=c.snapshot()
        state.head=faceSettings(key)
        const canvas=document.createElement('canvas')
        const png=await new Promise(resolve=>canvas.toBlob(resolve))
        state.attachments.referenceBack=await saveAsset(await png.arrayBuffer(),'check.png',
          {x:0,y:0,height:1,flip:false,rotation:0})
        await c.replace(state,{fit:false})
        c.switchTab('Hair',false,'Hairstyle')
        await wait(launch)
        await sleep(700)
        const original=await snapshot(),repeat=await snapshot()
        const unrelated=async()=>{
          const copy={...c.s.attachments}
          delete copy.groom
          const hashes=[]
          for(const item of Object.values(copy))if(item?.id)hashes.push(await assetId(await getAsset(item.id)))
          return JSON.stringify([copy,hashes,c.s.head])
        }
        const prior=await unrelated()
        check(!!c.s.attachments.referenceBack,'missing unrelated reference')
        const begin=performance.now()
        let first,both
        const watch=new MutationObserver(()=>{
          if(ready())first??=performance.now()-begin
          if(ready()===2)both??=performance.now()-begin
        })
        watch.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['disabled']})
        launch().click()
        await wait(()=>both)
        watch.disconnect()
        tile('twins').click()
        await window.panelShot()
        set('Part',12)
        tile('low').click()
        await sleep(350)
        check(tile('low').getAttribute('aria-pressed')==='true','stale selection')
        q('.gather-shelf .groom-row .secondary').click()
        const after=await snapshot()
        launch().click()
        await wait(()=>!!tile('low'))
        await c.save()
        const during=await assetId(new TextEncoder().encode(JSON.stringify(c.saved.find(x=>x.id===c.saveId).state)))
        await wait(()=>ready()===2)
        q('.gather-shelf .groom-row .secondary').click()
        const parity=original.state===repeat.state&&after.state===original.state&&during===original.state&&
          original.image===repeat.image&&original.image===after.image
        const trials=[]
        for(const [index,id] of ['low','twins'].entries()){
          for(const sign of [-1,1]){
            await wait(launch)
            launch().click()
            await wait(()=>ready()===2)
            tile(id).click()
            set('Part',sign*18)
            set('Fringe',sign)
            if(index)set('Tie spacing',90)
            set('Tie drop',76)
            set('Length',326)
            const apply=()=>q('.gather-shelf .primary')
            await wait(()=>apply()&&!apply().disabled)
            const count=c.undo.length
            const prev=c.s.attachments.groom?.id
            apply().click()
            await wait(()=>!c.loading)
            const item=c.s.attachments.groom,g=c.s.look.groom
            check(item&&g?.gather?.id===id&&g.gather.part===sign*18&&g.gather.fringe===sign,'applied controls')
            check(c.undo.length===count+1&&await unrelated()===prior,'apply history or unrelated data')
            const studio=c.stage.figure.studio
            check(!researchHair(g,studio.asset,item.id),'terms')
            const files={}
            includeHairNotice(files,g,studio.asset,item.id)
            check(!!files['TERMS.txt'],'missing terms')
            const sim=simulate(studio.styled,g,studio.colliders,studio.scalp,studio.contact)
            let peak=0
            for(let i=0;i<432;i++){
              sim.step(i*dt,shakeForce(i*dt))
              if(i%36===0)for(const x of sim.delta)peak=Math.max(peak,Math.abs(x))
            }
            check(Number.isFinite(peak)&&peak>0,'motion')
            studio.view.motion.image.data.set(sim.delta)
            studio.view.motion.needsUpdate=true
            studio.stop()
            check(studio.view.motion.image.data.every(x=>x===0),'rest')
            await c.travel(-1)
            check(c.s.attachments.groom?.id===prev,'undo')
            await c.travel(1)
            check(c.s.attachments.groom.id===item.id&&await unrelated()===prior,'redo')
            await c.save()
            const saved=c.saved.find(x=>x.id===c.saveId)
            await c.replace(normalizeProject(saved.state,c.library),{fit:false,id:saved.id})
            check(c.s.look.groom.gather.asset===item.id&&c.stage.figure.studio.assetId===item.id&&
              await assetId(await getAsset(item.id))===item.id,'reopen')
            await wait(launch)
            launch().click()
            await wait(()=>ready()===2)
            tile(id).click()
            const control=name=>q('.gather-shelf [aria-label="'+name+'"]')
            const value=name=>Number(control(name).value)
            check(value('Part')===sign*18&&value('Fringe')===sign&&value('Length')===326&&
              value('Tie drop')===76,'restored shelf controls')
            if(index)check(value('Tie spacing')===90&&
              control('Tie spacing').parentElement.querySelector('output').textContent==='180 mm','restored spacing')
            q('.gather-shelf .groom-row .secondary').click()
            trials.push({id,sign,peak})
          }
        }
        return {key,first,both,original,repeat,after,during,parity,trials,saved:c.saveId}
      },key)
      // Reopen from the same browser store with a new JS module cache.
      await page.reload()
      await page.waitForFunction(()=>window.humanoit?.stage&&!window.humanoit.loading,null,{timeout:240000})
      await page.evaluate(async()=>{
        const c=window.humanoit
        const {gatherReady,localGather}=await import('/src/hair-studio/draft-registry.js')
        await gatherReady
        if(!localGather(c.s.look.groom,c.stage.figure.studio.assetId))throw Error('Missing gather on reload')
      })
      results.push(result)
      console.log(key,result.first,result.both,result.parity)
      await writeFile(join(out,'results.json'),JSON.stringify(results,null,2))
    }finally{await page.close()}
  }
}finally{await browser.close()}
const median=k=>results.map(x=>x[k]).sort((a,b)=>a-b)[3]
console.log('median ms',median('first'),median('both'))
assert(results.every(r=>r.parity))
assert(median('first')<=2000&&median('both')<=6000)
