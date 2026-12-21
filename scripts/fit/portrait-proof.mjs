// Private study on a fresh development editor. The reference tile is for
// visual review only. Camera keys apply to renders, never to the reference.
import {createHash} from 'node:crypto'
import {readFile,writeFile} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {parseArgs} from 'node:util'
import {chromium} from 'playwright-core'
import {prepare,loopbackOrigin,isolate} from './drawing.mjs'

export function options(args,server){
  const file={type:'string'}
  const {positionals,values}=parseArgs({args,allowPositionals:true,options:{baseline:file,out:file,reference:file,url:file,'compare-front':{type:'boolean'}}})
  if(positionals.length!==1||!values.out||!values.reference||!(values.url||server))
    throw Error('Usage: node scripts/fit/portrait-proof.mjs candidate.face.json --reference front.png --out NEW_DIR --url http://127.0.0.1:5848/editor [--baseline prior.face] [--compare-front]')
  const origin=loopbackOrigin(values.url||server)
  const inputs={reference:values.reference,...values.baseline&&{baseline:values.baseline},candidate:positionals[0]}
  return {origin,out:resolve(values.out),inputs,compare:values['compare-front']}
}

export function checkViews(views){
  const cameras=new Map()
  for(const {view,cameraKey} of views){
    if(!cameraKey||cameras.has(view)&&cameras.get(view)!==cameraKey)throw Error('Camera changed for '+view)
    cameras.set(view,cameraKey)
  }
}

// Run in the disposable editor. Rebuild each identity from the same full
// body snapshot so a previous face cannot leave a brow, lip chart or tint.
async function capture({reference,faces}){
  const ctx=window.humanoit,{view,body}=ctx
  const {run}=await import('/src/automation/controls.js')
  const {readFaceFile,parseFace,applyFace}=await import('/src/precision/document.js')
  const {importCreatorFace}=await import('/src/state/face.js')
  const {faceSettings}=await import('/src/head/catalog.js')
  if(!body.head||ctx.s.preset!=='asian'||ctx.s.rig)throw Error('Expected an editable Asian starter with Creator packages installed.')
  await body.head.enableCreator()
  const initial=ctx.snapshot(),frames=[],cameras=new Map()
  const size=512,h=39,canvas=document.createElement('canvas'),g=canvas.getContext('2d')
  canvas.width=4*size;canvas.height=2*faces.length*(size+h)
  g.fillStyle='#16181c';g.fillRect(0,0,canvas.width,canvas.height)
  g.fillStyle='#ffffff';g.font='19px sans-serif'
  let index=0
  async function tile(label,url){
    const image=new Image()
    image.src=url
    await image.decode()
    const x=(index%4)*size,y=Math.floor(index++/4)*(size+h)
    const zoom=size/Math.max(image.width,image.height),w=image.width*zoom,v=image.height*zoom
    g.drawImage(image,x+(size-w)/2,y+(size-v)/2,w,v)
    g.fillText(label,x+12,y+size+25)
  }
  // Set all cameras on the same unedited starter. Adding or changing a
  // baseline must never alter the framing of a candidate.
  ctx.s.look.hair='none'
  ctx.draw()
  for(const key of ['front','threeQuarter','left','low','eyes']){
    view.focus(key==='eyes'?'eyes':'head',['low','eyes'].includes(key)?'front':key,false)
    if(key==='low')view.rotate(-44,-54)
    cameras.set(key,view.save())
  }
  for(const {role,data,binary} of faces){
    const start=performance.now()
    const bytes=Uint8Array.from(atob(data),c=>c.charCodeAt(0))
    ctx.s=structuredClone(initial)
    if(binary)ctx.s.head=(await importCreatorFace(body,bytes)).head
    else{
      const doc=parseFace(await readFaceFile(new Blob([bytes])),body.head)
      applyFace(ctx.s,doc)
      ctx.s.head={...faceSettings(),...ctx.s.head}
    }
    delete ctx.s.attachments.face
    Object.assign(ctx.s.look,{shade:'studio',renderStyle:'realistic',hair:'none',animeFace:false})
    const loaded=performance.now()-start,first=frames.length
    const importedExpression={expression:ctx.s.head.expression,rawExpression:ctx.s.head.rawExpression}
    await tile('Original reference · unregistered',reference)
    for(const [label,key,expression={},shade='studio'] of [
      ['Neutral front','front'],['Neutral three-quarter','threeQuarter'],['Neutral profile','left'],
      ['Half blink','eyes',{blink:.5}],['Open jaw','front',{jawOpen:.65}],
      ['Under jaw','low'],['Under jaw · Clay','low',{},'clay']
    ]){
      const t=performance.now()
      ctx.s.head.expression=expression
      ctx.s.head.rawExpression={}
      ctx.s.look.shade=shade
      ctx.draw()
      view.restore(cameras.get(key))
      const {image,cameraKey}=run(ctx,'humanoit_capture',{angle:'current',width:size,height:size},
        {signal:new AbortController().signal,progress(){}})
      const png=image.data
      await tile(role+' · '+label,'data:image/png;base64,'+png)
      frames.push({role,label,view:key,expression,shade,cameraKey,png,ms:performance.now()-t})
    }
    frames[first].importMs=loaded
    frames[first].importedExpression=importedExpression
  }
  return {frames,sheet:canvas.toDataURL().split(',')[1],body:ctx.s.preset,pose:ctx.s.pose,light:ctx.s.look.light}
}

async function proof({origin,out,inputs,compare}){
  const start=performance.now(),files={},faces=[]
  let reference
  for(const [role,path] of Object.entries(inputs)){
    const bytes=await readFile(path),data=bytes.toString('base64')
    files[role]=createHash('sha256').update(bytes).digest('hex')
    if(role==='reference'){
      const prefix=bytes.subarray(0,8).toString('hex')
      const mime=prefix==='89504e470d0a1a0a'?'png':prefix.startsWith('ffd8ff')?'jpeg':null
      if(!mime)throw Error('Choose a PNG or JPEG reference.')
      reference='data:image/'+mime+';base64,'+data
    }else faces.push({role,data,binary:/\.face$/i.test(path)})
  }
  const dir=await prepare(out)
  const browser=await chromium.launch({channel:'chrome'})
  try{
    const page=await browser.newPage({viewport:{width:1440,height:900},serviceWorkers:'block',reducedMotion:'reduce'})
    const errors=await isolate(page,origin)
    await page.goto(origin+'/editor?qa=1&preset=asian&tab=Face&tool=Shape&motion=off')
    await page.waitForFunction(()=>window.humanoit?.model&&!humanoit.loading&&document.documentElement.dataset.ready==='true',null,{timeout:90000})
    const readyMs=performance.now()-start
    const {frames,sheet,...settings}=await page.evaluate(capture,{reference,faces})
    if(errors.length)throw Error(errors.join('\n'))
    checkViews(frames)
    const save=(file,bytes)=>writeFile(join(dir,file),bytes,{mode:0o600,flag:'wx'})
    if(compare){
      const fronts=frames.filter(f=>f.view==='front'&&!Object.keys(f.expression).length)
        .map(f=>({role:f.role,url:'data:image/png;base64,'+f.png}))
      const result=await page.evaluate(async({reference,fronts})=>{
        try{
          const {compareFront}=await import('/scripts/fit/front-landmarks.mjs')
          return await compareFront(reference,fronts)
        }catch(e){return {error:e.message}}
      },{reference,fronts})
      if(result.error){
        settings.frontError=result.error
        console.error('Front comparison unavailable:',result.error)
        process.exitCode=1
      }else{
        settings.front={unit:'px at 180 px eye-center spacing',sides:'image',rows:result.rows}
        await save('front.png',Buffer.from(result.png,'base64'))
        console.table(result.rows.slice(1).map(r=>({role:r.role,...r.delta})))
        console.table(result.rows.slice(1).map(r=>({role:r.role,...r.toneDelta})))
      }
    }
    for(const [i,frame] of frames.entries()){
      frame.file=frame.role+'-'+(i%7+1)+'.png'
      await save(frame.file,Buffer.from(frame.png,'base64'))
      delete frame.png
    }
    await save('sheet.png',Buffer.from(sheet,'base64'))
    const elapsedMs=performance.now()-start
    await save('report.json',JSON.stringify({files,...settings,readyMs,elapsedMs,frames},null,2)+'\n')
    console.log(join(dir,'sheet.png'),(elapsedMs/1000).toFixed(1)+'s')
  }finally{await browser.close()}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{await proof(options(process.argv.slice(2),process.env.HUMANOIT_URL))}
  catch(e){console.error(e.message);process.exitCode=1}
}
