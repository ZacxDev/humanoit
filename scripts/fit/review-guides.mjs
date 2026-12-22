// Exercise the MCP proposal/apply handlers and Wizard cameras on a detached project.
import {chromium} from 'playwright-core'
import {existsSync} from 'node:fs'
import {mkdir,realpath,stat,writeFile} from 'node:fs/promises'
import {dirname,join} from 'node:path'

const [url,project,front,side,design,out,...extra]=process.argv.slice(2)
if(!out||extra.length||!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(url)||!project.endsWith('.humanoit'))
  throw Error('Usage: node scripts/fit/review-guides.mjs LOCAL_DEV_URL PROJECT.humanoit FRONT.png PROFILE.png DESIGN.json|STYLE.hair|- NEW_PRIVATE_DIR')
for(let d=await realpath(dirname(out));d!==dirname(d);d=dirname(d))
  if(existsSync(join(d,'.git')))throw Error('Choose a private directory outside Git.')
const files=[project,front,side]
if(design!=='-')files.push(design)
for(const [i,file] of files.entries())if((await stat(file)).size>[256e6,32e6,32e6,design.endsWith('.hair')?32e6:1e6][i])throw Error('Oversized input.')
await mkdir(out,{mode:0o700})
const browser=await chromium.launch({channel:'chrome'})
try{
  const page=await browser.newPage({viewport:{width:1450,height:980},reducedMotion:'reduce'})
  page.on('pageerror',e=>console.error(e.message))
  await page.goto(url+'/editor.html?qa=1&preset=asian&motion=off')
  await page.waitForFunction(()=>window.humanoit&&!humanoit.loading)
  const input=await page.evaluateHandle(()=>{
    const el=document.createElement('input')
    el.type='file'
    el.multiple=true
    return el
  })
  await input.asElement().setInputFiles(files)
  const result=await page.evaluate(async el=>{
    const [project,front,side,design]=el.files
    const {runEditorCommand}=await import('/src/automation/editor.js')
    const {comparisonSheet}=await import('/src/wizard/comparison.js')
    const {captureBranch}=await import('/src/automation/review-capture.js')
    const ctx=window.humanoit
    if(!await ctx.importDocument(project))throw Error('Could not open the bundled project.')
    const options={progress(){},guard(){},signal:new AbortController().signal,capture:true,files:true}
    const call=(name,args)=>runEditorCommand(ctx,'control','humanoit_'+name,args,options)
    let applied
    if(design?.name.endsWith('.hair')){
      const {readHairFile,setHairStyle}=await import('/src/hair-studio/library.js')
      const state=ctx.snapshot()
      setHairStyle(state,await readHairFile(design))
      state.look.head=ctx.s.look.head
      if(!await ctx.task('Reopening strands…',()=>ctx.replace(state,{fit:false,keep:true,id:ctx.saveId})))
        throw Error('Could not reopen the hairstyle.')
      applied={groups:state.look.groom.lockGroups??[]}
    }else if(design){
      const plan=await call('design_hair',{design:JSON.parse(await design.text())})
      applied=await call('apply_hair_design',{proposal:plan.proposal})
      if(!applied.visible)throw Error('Applied groom is hidden.')
    }
    const result=await captureBranch(ctx,'hair',options)
    const sheet=await comparisonSheet({nodeId:'hair',reference:{front,side},result})
    async function encode(blob){
      const reader=new FileReader()
      const done=new Promise((resolve,reject)=>{reader.onload=()=>resolve(reader.result.split(',')[1]);reader.onerror=reject})
      reader.readAsDataURL(blob)
      return done
    }
    const measured=applied?await call('measure_hair_guides',{}):null
    return {measured,project:ctx.s.name,groups:applied?.groups.length,images:{
      ['comparison.'+(sheet.type==='image/png'?'png':'jpg')]:await encode(sheet),
      'front.png':await encode(result.front),'profile.png':await encode(result.side)}}
  },input)
  for(const [file,data] of Object.entries(result.images))
    await writeFile(join(out,file),Buffer.from(data,'base64'),{flag:'wx',mode:0o600})
  if(result.measured)await writeFile(join(out,'settled.json'),JSON.stringify(result.measured),{flag:'wx',mode:0o600})
  console.log('Captured',result.project,result.groups??'original','in',out)
}finally{await browser.close()}
