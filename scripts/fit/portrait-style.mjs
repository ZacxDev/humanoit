// Compare independent editable portrait recipes on a disposable Petite body.
// Projects are private files only. Never write to the user’s editor or library.
import {createHash} from 'node:crypto'
import {readFile,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {parseArgs} from 'node:util'
import {chromium} from 'playwright-core'
import {controls,lashes,allPresets} from '../../src/head/catalog.js'
import {anatomy} from '../../src/head/anatomy.js'
import {skinControls} from '../../src/skin/parameters.js'
import {appearanceControls} from '../../src/portrait/complexion.js'
import {accents} from '../../src/portrait/accents.js'
import {eyeFields,opticalKeys,paintEye} from '../../src/portrait/eye-settings.js'
import {checkedMakeup,makeupDefaults} from '../../src/portrait/makeup.js'
import {lashSettings,lashDefaults} from '../../src/portrait/head-properties.js'
import {prepare,loopbackOrigin,isolate} from './drawing.mjs'
import {fitStages,plan,regressions,checkMotion,motionCandidates} from './portrait-pass.mjs'
import {checkViews} from './portrait-proof.mjs'

const record=value=>value&&typeof value==='object'&&!Array.isArray(value)
const byId=fields=>Object.fromEntries(fields.map(c=>[c.id,c]))
const shapes=byId(controls),sides=byId(Object.values(anatomy).flat())
const lookFields=byId([...appearanceControls.filter(c=>c.group!=='Nails'),...skinControls.filter(c=>!/^skin(Patch|Body|Joint)/.test(c.id)),...accents,
  ...Object.values(eyeFields),{id:'skin',type:'color'}])
const lights={lightAngle:[-180,180],keyElevation:[-30,80],exposure:[-2,2],keyPower:[0,200],
  keyShadow:[0,100],keyWarmth:[-100,100],fillPower:[0,200],edgePower:[0,200],ambientPower:[0,200]}
function fields(input,allowed){
  if(!record(input)||!Object.keys(input).length)throw Error('Expected a nonempty group of controls.')
  for(const key of Object.keys(input))if(!Object.hasOwn(allowed,key)||input[key]==null)throw Error('Unsupported control · '+key)
  return Object.entries(input)
}
function number(id,value,min,max){
  if(!Number.isFinite(value)||value<min||value>max)throw Error(id+' must be in ['+min+', '+max+']')
  return value
}

export function variant(base,patch){
  const recipe=structuredClone(base),{look,head,lighting}=recipe
  fields(patch,{head:true,look:true,lighting:true})
  if('head' in patch){
    const source=patch.head
    fields(source,{values:true,anatomy:true,lashes:true})
    if('lashes' in source){
      if(!lashes.some(c=>c.id===source.lashes)&&source.lashes!=='none')throw Error('Unknown lash style')
      head.lashes=source.lashes
      look.creatorLashes=lashSettings(look.creatorLashes)
      if(head.lashes==='default')look.creatorLashes.bEnableGrooms=true
    }
    if('values' in source)for(const [key,v] of fields(source.values,shapes)){
      const {min,max}=shapes[key]
      head.values??={}
      head.values[key]=number(key,v,min,max)
    }
    if('anatomy' in source)for(const [side,values] of fields(source.anatomy,{left:true,right:true})){
      head.anatomy??={}
      const region=head.anatomy[side]??={}
      for(const [key,v] of fields(values,sides))region[key]=number(key,v,-100,100)
    }
  }
  if('lighting' in patch)for(const [key,v] of fields(patch.lighting,{...lights,light:true})){
    if(key==='light'){
      if(!['daylight','nocturne','softbox','graphite','sand'].includes(v))throw Error('Unknown lighting mood')
      lighting.light=v
    }else lighting[key]=number(key,v,...lights[key])
  }
  if('look' in patch)for(const [key,v] of fields(patch.look,{...lookFields,creatorLashes:true,creatorMakeup:true,eyeSource:true})){
    if(key==='creatorLashes'){
      fields(v,lashDefaults)
      look.creatorLashes=lashSettings({...look.creatorLashes,...v})
    }else if(key==='creatorMakeup'){
      const makeup=checkedMakeup(look.creatorMakeup)
      for(const [group,layer] of fields(v,makeupDefaults)){
        fields(layer,makeupDefaults[group])
        Object.assign(makeup[group],layer)
      }
      look.creatorMakeup=checkedMakeup(makeup)
    }else if(key==='eyeSource'){
      if(v!=='studio'&&!(v==='creator'&&look.creatorEyes))throw Error('Choose studio or use an existing Creator eye pair.')
      look.eyeSource=v
    }else{
      const c=lookFields[key]
      if(c.type==='color'||typeof c.default==='string'){
        if(typeof v!=='string'||!/^#[a-f0-9]{6}$/i.test(v))throw Error('Invalid color · '+key)
      }else number(key,v,c.min??0,c.max??100)
      if(Object.hasOwn(eyeFields,key)){
        if((patch.look.eyeSource??look.eyeSource)==='creator'&&look.creatorEyes&&!opticalKeys.includes(key))
          throw Error('Set look.eyeSource to studio to edit procedural eyes.')
        paintEye(look,'both',key,v)
      }else look[key]=v
    }
  }
  const lashPatch=patch.look?.creatorLashes
  if(lashPatch){
    if(head.lashes==='none')throw Error('Choose a visible lash style first.')
    if(look.creatorLashes.bEnableGrooms===false){
      if(!head.lashes||head.lashes==='default')throw Error('Choose a named lash card to disable grooms.')
      if(['UpperLength','LowerLength','FibreWidth','Curl','Fan','Clumping'].some(k=>k in lashPatch))
        throw Error('Enable grooms before adjusting individual lash fibres.')
    }
  }
  return recipe
}

// Back off only the eye geometry in a proposed edit. Keep all appearance,
// jaw, brow and other edits constant. Interpolate absolute slider values
// from the actual starting identity, including inherited preset defaults.
export function eyeSteps(base,patch){
  variant(base,patch)
  const eyeIds=new Set(anatomy.Eyes.map(c=>c.id))
  const current=base.head,steps={}
  for(const pct of [75,50,25,0]){
    const next=structuredClone(patch)
    let affected=false
    function scale(group,key,start){
      if(group[key]!==start)affected=true
      group[key]=start+(group[key]-start)*pct/100
    }
    const values=next.head?.values
    for(const key of Object.keys(values??{}))if(shapes[key].group==='Eyes')
      scale(values,key,current.values?.[key]??allPresets[current.preset]?.values?.[key]??0)
    for(const [side,row] of Object.entries(next.head?.anatomy??{}))
      for(const key of Object.keys(row))if(eyeIds.has(key))
        scale(row,key,current.anatomy?.[side]?.[key]??0)
    if(!affected)throw Error('Eye steps require an edit to eye shape or anatomy.')
    steps['eyes'+pct]=next
  }
  return steps
}

export function names(input,steps=[]){
  if(!record(input)||Object.keys(input).length>6)throw Error('Choose up to six named variations.')
  const used=new Set(['baseline','reference',...steps])
  for(const key of Object.keys(input)){
    if(!/^[a-z][a-z0-9_-]{0,23}$/i.test(key)||used.has(key.toLowerCase()))throw Error('Invalid or duplicate name · '+key)
    used.add(key.toLowerCase())
  }
  return Object.keys(input)
}

// In-page setup. Parse the input with the editor and capture only the
// fields that can travel in a reusable face. Pin cameras on the starter.
async function setup({source,headFile}){
  const ctx=window.humanoit,{body,view}=ctx
  const {checkedRecipe,bundle,readProject}=await import('/src/app/storage.js')
  const {captureFace,useFace,sameFace}=await import('/src/app/face-recipe.js')
  const {faceSettings,expressionPresets}=await import('/src/head/catalog.js')
  const {readFaceFile,parseFace,applyFace,faceDocument,faceJSON}=await import('/src/precision/document.js')
  const {run}=await import('/src/automation/controls.js')
  if(!body.head||ctx.s.preset!=='asian'||ctx.s.rig)throw Error('Expected an editable Petite starter. Check Creator packages.')
  await body.head.enableCreator()
  const parse=async text=>parseFace(await readFaceFile(new Blob([text])),body.head)
  const input=JSON.parse(source)
  const initial=ctx.snapshot()
  Object.assign(ctx.s.look,{hair:'none',showHair:false,shade:'studio',renderStyle:'realistic'})
  ctx.draw()
  const cameras={}
  for(const key of ['front','threeQuarter','left','eyes']){
    view.focus(key==='eyes'?'eyes':'head',key==='eyes'?'front':key,false)
    cameras[key]=view.save()
  }
  if(input.version===1){
    applyFace(ctx.s,await parse(source))
    ctx.s.head={...faceSettings(),...ctx.s.head}
    delete ctx.s.attachments.face
  }else{
    if(!input.head||!input.look||!input.lighting||input.look.animeFace||input.recommendedFill==='anime')
      throw Error('Use a Creator .face.json or captured realistic recipe.')
    useFace(ctx.s,checkedRecipe(input),true)
  }
  if(headFile){
    const {head}=await parse(headFile)
    if(head.preset!==ctx.s.head.preset)throw Error('Replacement head must have the same underlying identity.')
    ctx.s.head={...faceSettings(),...head}
  }
  const base=captureFace(ctx.s)
  window.renderVariant=async({recipe,role,size,expressions})=>{
    const start=performance.now(),state=structuredClone(initial)
    const card=checkedRecipe(recipe)
    useFace(state,card,true)
    state.head.expression={}
    state.head.rawExpression={}
    if(state.head.teeth)delete state.head.teeth.jawOpen
    Object.assign(state.look,{hair:'none',showHair:false,shade:'studio',renderStyle:'realistic'})
    await ctx.openIdentity(state)
    ctx.draw()
    const saved=captureFace(state)
    const reopened=checkedRecipe(JSON.parse(JSON.stringify(saved)))
    if(!sameFace(state,reopened,true))throw Error(role+' changed when reopened.')
    const face=faceJSON(faceDocument(state.head,state.look,role))
    await parse(face)
    // Import face reads the active head from a project. Never include
    // the study reference, library collections or external files.
    if(Object.keys(state.attachments).length)throw Error('Unexpected attachments in the starter project.')
    const {wardrobe,faceLibrary,lipLibrary,...standalone}=state
    const archive=await bundle({...standalone,name:role})
    const project=await readProject(archive,ctx.library)
    if(!sameFace(project,saved,true))throw Error(role+' changed after importing the project.')
    const projectData=await new Promise((resolve,reject)=>{
      const reader=new FileReader()
      reader.onload=()=>resolve(reader.result.split(',')[1])
      reader.onerror=()=>reject(reader.error)
      reader.readAsDataURL(new Blob([archive]))
    })
    const frames=[]
    for(const [label,viewKey,expression] of [
      ['Front','front',{}],['Oblique','threeQuarter',{}],['Profile','left',{}],
      ['Blink 72%','eyes',{blink:.72}],['Smile','front',expressionPresets.smile.values],
      ...expressions?[
        ['Full smile','front',{smile:1}],['Blink','eyes',{blink:1}],['Jaw','front',{jawOpen:.65}]
      ]:[]
    ]){
      state.head.expression=structuredClone(expression)
      ctx.draw()
      view.restore(cameras[viewKey])
      const {image,cameraKey}=run(ctx,'humanoit_capture',{angle:'current',width:size,height:size},
        {signal:new AbortController().signal,progress(){}})
      frames.push({role,label,view:viewKey,expression,cameraKey,png:image.data})
    }
    return {frames,recipe:saved,face,projectData,ms:performance.now()-start}
  }
  return {base,pose:ctx.s.pose,body:ctx.s.preset}
}

async function review({reference,rows,compare}){
  const canvas=document.createElement('canvas'),g=canvas.getContext('2d')
  const size=420
  canvas.width=size*(rows[0].length+1);canvas.height=rows.length*(size+36)
  g.fillStyle='#17191f';g.fillRect(0,0,canvas.width,canvas.height)
  g.fillStyle='#fff';g.font='18px sans-serif'
  for(const [i,row] of rows.entries()){
    const y=i*(size+36)
    for(const [j,item] of [{label:'Reference',url:reference},...row].entries()){
      const img=new Image()
      img.src=item.url
      await img.decode()
      const scale=size/Math.max(img.width,img.height),w=img.width*scale,h=img.height*scale
      g.drawImage(img,j*size+(size-w)/2,y+(size-h)/2,w,h)
      g.fillText((j?row[0].role+' · ':'')+item.label,j*size+10,y+size+25)
    }
  }
  const result={sheet:canvas.toDataURL().split(',')[1]}
  if(compare)try{
    const {compareFront}=await import('/scripts/fit/front-landmarks.mjs')
    result.front=await compareFront(reference,rows.map(row=>row[0]))
  }catch(e){result.frontError=e.message}
  return result
}

const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
export function options(args,server){
  const file={type:'string'}
  const {values:v,positionals}=parseArgs({args,allowPositionals:true,options:{
    variants:file,head:file,left:file,right:file,size:file,fit:file,mark:file,out:file,url:file,reference:file,expressions:{type:'boolean'},'eye-steps':{type:'boolean'},motion:{type:'boolean'},'compare-front':{type:'boolean'}}})
  if(positionals.length!==1||!v.reference||!v.out||!(v.url||server))
    throw Error('Usage: node scripts/fit/portrait-style.mjs INPUT.json --reference front.png --out NEW_DIR --url http://localhost:5848/editor [--variants variations.json] [--head corrected.face.json] [--fit skin,lighting,lips] [--left profile.png] [--right profile.png] [--size 512|1024|1280] [--expressions] [--eye-steps] [--compare-front] [--motion]')
  const size=Number(v.size??512)
  if(![512,1024,1280].includes(size))throw Error('Choose size 512, 1024 or 1280.')
  const fit=plan(v.fit,v.mark)
  if((v.left||v.right)&&!fit.steps.includes('shape'))throw Error('Profile inputs require --fit shape.')
  return {...v,...fit,size,input:positionals[0],origin:loopbackOrigin(v.url||server)}
}
async function main(opt){
  const start=performance.now(),files={}
  const read=async key=>{
    const data=await readFile(opt[key])
    files[key]=sha(data)
    return data
  }
  const src=(await read('input')).toString()
  const headFile=opt.head&&(await read('head')).toString()
  const patches=opt.variants?JSON.parse(await read('variants')):{}
  names(patches,opt.steps)
  if(opt['eye-steps']){
    if(Object.keys(patches).length!==1||/^eyes(0|25|50|75)$/i.test(Object.keys(patches)[0]))
      throw Error('Use --eye-steps with exactly one named variant. Names eyes0/25/50/75 are reserved.')
    opt.motion=true
  }
  async function photo(key){
    const image=await read(key),magic=image.subarray(0,8).toString('hex')
    const mime=magic==='89504e470d0a1a0a'?'png':magic.startsWith('ffd8ff')?'jpeg':null
    if(!mime)throw Error('Use a PNG or JPEG reference.')
    return 'data:image/'+mime+';base64,'+image.toString('base64')
  }
  const reference=await photo('reference'),profiles=[]
  for(const angle of ['Left','Right']){
    const key=angle.toLowerCase()
    if(opt[key])profiles.push({angle,url:await photo(key),hash:files[key]})
  }
  const dir=await prepare(opt.out)
  const save=(file,data)=>writeFile(join(dir,file),data,{mode:0o600,flag:'wx'})
  const browser=await chromium.launch({channel:'chrome'})
  try{
    const page=await browser.newPage({viewport:{width:1440,height:900},serviceWorkers:'block',reducedMotion:'reduce'})
    const errors=await isolate(page,opt.origin)
    await page.goto(opt.origin+'/editor?qa=1&preset=asian&tab=Face&tool=Shape&motion=off')
    await page.waitForFunction(()=>window.humanoit?.model&&!humanoit.loading&&document.documentElement.dataset.ready==='true',null,{timeout:90000})
    const {base,...settings}=await page.evaluate(setup,{source:src,headFile})
    const rows=[],variants=[],frames=[]
    const recipes=[base]
    if(opt.steps.length){
      const {rows:stages,...registration}=await page.evaluate(fitStages,{reference,profiles,id:files.reference,steps:opt.steps,mark:opt.mark})
      settings.fit={...registration,stages:stages.map(({recipe,...data})=>data)}
      for(const stage of stages){
        recipes.push(stage.recipe)
        if(stage.info.warning)console.warn(stage.info.warning)
        if(stage.info.skipped)process.exitCode=1
      }
    }
    const fitted=recipes.at(-1)
    if(opt['eye-steps'])Object.assign(patches,eyeSteps(fitted,Object.values(patches)[0]))
    const extra=names(patches,opt.steps)
    const labels=['baseline',...opt.steps,...extra]
    recipes.push(...extra.map(name=>variant(fitted,patches[name])))
    for(const [i,role] of labels.entries()){
      const result=await page.evaluate(opt=>window.renderVariant(opt),{recipe:recipes[i],role,size:opt.size,expressions:opt.expressions})
      if(errors.length)throw Error(errors.join('\n'))
      const recipe=role+'.recipe.json',face=role+'.face.json'
      await save(recipe,JSON.stringify(result.recipe)+'\n')
      await save(face,result.face)
      const project=role+'.humanoit'
      await save(project,Buffer.from(result.projectData,'base64'))
      const row=[]
      for(const [j,{png,...frame}] of result.frames.entries()){
        const bytes=Buffer.from(png,'base64'),file=role+'-'+(j+1)+'.png'
        await save(file,bytes)
        row.push({role,label:frame.label,url:'data:image/png;base64,'+png})
        frames.push({...frame,file,sha256:sha(bytes)})
      }
      rows.push(row)
      // Each fitted row builds on its predecessor. Deliberate alternatives
      // start from the final fitted row, never from the previous alternative.
      const parent=Math.min(i-1,opt.steps.length)
      const changed=i?frames.slice(-row.length).filter((f,j)=>f.sha256!==frames[parent*row.length+j].sha256).map(f=>f.label):[]
      if(i&&!changed.length)console.warn(role+' produced identical frames. Check for inactive controls.')
      variants.push({role,recipe,face,project,comparedTo:labels[parent],patch:patches[role],changed,ms:result.ms})
    }
    checkViews(frames)
    const {sheet,front,frontError}=await page.evaluate(review,{reference,rows,compare:opt['compare-front']})
    await save('sheet.png',Buffer.from(sheet,'base64'))
    if(front){
      await save('front.png',Buffer.from(front.png,'base64'))
      settings.front={unit:'px at 180 px eye-center spacing',sides:'image',rows:front.rows}
      for(const variant of variants.slice(1)){
        const parent=front.rows.find(row=>row.role===variant.comparedTo)
        const current=front.rows.find(row=>row.role===variant.role)
        variant.worsened=regressions(parent,current)
        if(variant.worsened.length)console.warn(variant.role+' vs '+parent.role+' · review '+
          variant.worsened.map(c=>c.key+' '+c.prior.toFixed(1)+' → '+c.value.toFixed(1)).join(', '))
      }
    }
    if(opt.motion){
      settings.motion=await checkMotion(variants,file=>readFile(join(dir,file)))
      for(const [role,row] of Object.entries(settings.motion))if(row.flags.length)
        console.warn(role+' · '+row.flags.length+' motion flags. Inspect the worst pose in report.json.')
      settings.cleanCandidates=motionCandidates(variants,opt.steps.length)
      if(!settings.cleanCandidates.length)process.exitCode=1
    }
    if(frontError){console.error(frontError);process.exitCode=1}
    const elapsedMs=performance.now()-start
    await save('report.json',JSON.stringify({files,...settings,variants,frames,elapsedMs,frontError},null,2)+'\n')
    console.log(join(dir,'sheet.png'),(elapsedMs/1000).toFixed(1)+'s')
  }finally{await browser.close()}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{await main(options(process.argv.slice(2),process.env.HUMANOIT_URL))}
  catch(e){console.error(e.message);process.exitCode=1}
}
