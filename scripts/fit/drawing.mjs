// Private replay of References → Drawings → Body + pose. Requires a running
// local dev editor with the Creator pack and Chrome. Never opens a workspace.
// HUMANOIT_URL=http://127.0.0.1:5848/ node scripts/fit/drawing.mjs \
//   --front front.jpg --side left.jpg --back back.jpg --out /tmp/new-study
import {parseArgs} from 'node:util'
import {pathToFileURL} from 'node:url'
import {existsSync} from 'node:fs'
import {mkdir,realpath,writeFile} from 'node:fs/promises'
import {dirname,join,resolve,sep} from 'node:path'
import {chromium} from 'playwright-core'
import {measureSection} from './sections.mjs'

const angles=['Front','Side','Back']
const bands=['head','neck','chest','pelvis','legs','feet']

export function loopbackOrigin(server='http://127.0.0.1:5848/'){
  const url=new URL(server)
  if(url.protocol!=='http:'||!['localhost','127.0.0.1','[::1]'].includes(url.hostname)||url.username||url.password)
    throw Error('Use a loopback HTTP development server.')
  return url.origin
}

export function options(args,server){
  const origin=loopbackOrigin(server)
  const file={type:'string'},flag={type:'boolean',default:false}
  const {values:v}=parseArgs({args,options:{front:file,side:file,back:file,out:file,preset:{...file,default:'neutral'},native:flag,fixed:flag}})
  if(!v.front||!v.out)throw Error('Provide --front FILE [--side FILE] [--back FILE] --out NEW_DIR [--preset neutral|asian] [--fixed] [--native]')
  if(!['neutral','asian'].includes(v.preset))throw Error('Choose --preset neutral or --preset asian (Petite).')
  const inputs=angles.filter(a=>v[a.toLowerCase()]).map(angle=>({angle,file:v[angle.toLowerCase()]}))
  return {origin,preset:v.preset,inputs,out:resolve(v.out),anime:!v.native,calibrate:!v.fixed}
}

// Refuse an existing directory, including symlinks. Resolve the parent first
// so a private study cannot accidentally land in the checkout via an alias.
export async function prepare(out){
  out=resolve(out)
  const dir=join(await realpath(dirname(out)),out.split(sep).at(-1))
  for(let p=dirname(dir);p!==dirname(p);p=dirname(p))
    if(existsSync(join(p,'.git')))throw Error('Choose a new private directory outside Git.')
  await mkdir(dir,{mode:0o700})
  return dir
}

// Disposable runs never need the user's catalogs, write routes or external hosts.
export async function isolate(page,origin){
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('console',m=>{if(m.type()==='error'&&m.text().includes('Shader Error'))errors.push(m.text())})
  await page.route('**/*',route=>{
    const r=route.request(),url=new URL(r.url())
    if(url.origin!==origin||!['GET','HEAD'].includes(r.method()))return route.abort()
    if(url.pathname.startsWith('/api/humanoit/projects'))return route.fulfill({json:{projects:[],hairstyles:[]}})
    return route.continue()
  })
  await page.routeWebSocket('**/*',socket=>{
    const url=new URL(socket.url())
    if(url.protocol==='ws:'&&url.host===new URL(origin).host)socket.connectToServer()
    else socket.close()
  })
  return errors
}

async function solve(loaded){
  const ctx=window.humanoit,{body,stage}=ctx
  const {readDrawing,drawingView}=await import('/src/app/auto-align/drawing.js')
  const {drawingDisplay}=await import('/src/app/auto-align/drawing-display.js')
  const {outlineRows,edgeSamples}=await import('/src/app/auto-align/outline.js')
  const {drawingQuality}=await import('/src/app/auto-align/drawing-quality.js')
  const {createReferenceArmPoser,referenceArmPose}=await import('/src/app/reference-arm-pose.js')
  const {backSection}=await import('/src/app/auto-align/drawing-back.js')
  const {backFrame}=await import('/src/epic/back-surface.js')
  const {crossedFingers,crossedFaces}=await import('/src/app/auto-align/drawing-intersections.js')
  const {plantedPatches}=await import('/src/app/auto-align/drawing-feet.js')
  const {torsoDepth,napeStrip,depthProbes,sideChest}=await import('/scripts/fit/body-depth.mjs')
  const {extent}=await import('/src/math/mesh.js')
  const start=ctx.snapshot(),height=extent(ctx.model.positions)[1],origin=stage.figure.group.position.clone()
  const visible=drawingDisplay(body,start)
  const sheets=[]
  // A transverse strip across the unposed posterior surface, in mm.
  // These are shape observations, not measurements against a rear depth map.
  function relief({restJoints,restPositions}){
    const frame=backFrame(body,restJoints)
    if(!frame)return null
    const {base,height,radius,center}=frame
    const xs=Array.from({length:49},(_,i)=>center+radius*(i-24)/48)
    return [.4,.78,.94,1.02].map(level=>{
      const row=backSection(body,restPositions,xs,base+height*level)
      const z=row?.map(hit=>hit.z*1000)
      return {level,widthMm:radius*1000,rangeMm:z?Math.max(...z)-Math.min(...z):null,
        centerRecessMm:z?z[24]-(z[0]+z[48])/2:null}
    })
  }
  const depth=()=>({torso:torsoDepth(body,ctx.model),nape:napeStrip(body,ctx.model,visible)})
  const views=()=>sheets.map(({pair,mask})=>drawingView(body,pair,mask,height,origin,true,visible))
  try{
    for(const angle of loaded){
      const key='reference'+angle
      const pair={angle,key,item:()=>ctx.s.attachments[key],layer:document.querySelector('.ref-image[data-angle='+angle+']')}
      sheets.push({pair,mask:await readDrawing(pair)})
    }
    const before=drawingQuality(body,views(),ctx.model),backBefore=relief(ctx.model),depthBefore=depth()
    const begin=performance.now()
    const result=await ctx.dom.references.runFit(null,'both')
    const fitSeconds=(performance.now()-begin)/1000
    const info=result?.results?.find(r=>r.mode==='drawing')
    if(!info)throw Error(document.querySelector('.toast.show')?.textContent||'No fit returned. Check drawing alignment and solver guards.')
    const current=views()
    // Evaluating the starting body reuses live buffers. Restore before
    // measuring the candidate, including the optional side-only pose.
    let reprojected
    try{reprojected=drawingQuality(body,current,ctx.fitIdentity(false,start))}
    finally{ctx.draw()}
    const shared=drawingQuality(body,current,ctx.model)
    // Projected torso edge gaps (positive outside). Drop occluded edges
    // from the averages and retain the sample count beside each value.
    const edges=edgeSamples(outlineRows(body,ctx.model,current))
    for(const row of shared){
      const gaps=edges.filter(e=>e.view.angle===row.angle&&Number.isFinite(e.gap))
      const worst=gaps.sort((a,b)=>Math.abs(b.gap)-Math.abs(a.gap))[0]
      row.torsoEdges={samples:gaps.length,meanAbsMm:gaps.length?gaps.reduce((s,e)=>s+Math.abs(e.gap),0)/gaps.length:null,
        worst:worst?{region:worst.region,side:worst.sign===1?'right':'left',gapMm:worst.gap}:null}
    }
    const side=current.find(v=>v.side)
    let alternate=null
    if(side&&referenceArmPose(ctx.s)){
      const posed=createReferenceArmPoser(body)(ctx.s,ctx.model)
      alternate={...drawingQuality(body,[side],posed)[0],crossedFingers:crossedFingers(body,posed.positions)}
    }
    const after={...depth(),sideChest:sideChest(body,ctx.model,current)}
    const probes=depthProbes(ctx,current,after.torso,after.sideChest)
    return {depth:{before:depthBefore,after,probes},fitSeconds,preset:start.preset,changed:info.changed,before,reprojected,shared,alternate,
      crossedFingers:crossedFingers(body,ctx.model.positions),
      crossedFeet:crossedFaces(body,ctx.model.positions,(anchor,i)=>anchor[i+1]<.20),
      planted:plantedPatches(body.anchor,ctx.model.positions),backBefore,backAfter:relief(ctx.model),
      registration:current.map(v=>({angle:v.angle,...v.placement,inputId:ctx.s.attachments[v.key].id}))}
  }finally{visible?.dispose()}
}

export function check(report){
  for(const rows of [report.before,report.reprojected,report.shared]){
    if(!rows?.length||rows.length!==report.registration.length||
      rows.some((r,i)=>r.angle!==report.registration[i].angle||!Number.isFinite(r.full)))
      throw Error('Incomplete drawing measurements.')
  }
  const warnings=[]
  if(report.shared.every((r,i)=>r.full<=report.reprojected[i].full))warnings.push('No view improved on the starting body through the new cameras.')
  if(!report.changed)warnings.push('No body or pose control changed. Check for camera-only improvement.')
  if(report.crossedFingers||report.alternate?.crossedFingers)warnings.push('Inspect finger intersections before retaining this pose.')
  if(report.crossedFeet)warnings.push('Inspect toe or foot intersections.')
  if(!report.planted)warnings.push('Check stance, floor and lift at the heel and forefoot.')
  if(!report.shared.some(r=>r.angle==='Side'))warnings.push('Missing profile. Depth is underconstrained.')
  const depth=report.depth?.after
  if(depth){
    const {torso,nape}=depth
    if(!torso||torso.chestLeadMm===null||torso.back.some(r=>!r.strip))
      warnings.push('Incomplete torso sections. Inspect the profile and obliques directly.')
    if(torso?.chestLeadMm<0)warnings.push('The upper abdomen projects beyond the chest. Check the reference profile.')
    if(torso?.back.some(r=>r.level>=.94&&r.strip&&r.strip.rangeMm<1))
      warnings.push('Under 1 mm of depth variation across an upper back strip. Inspect the blade relief at 115° and 150°.')
    if(!nape)warnings.push('Nape section unavailable. Inspect the visible neck seam.')
    else if(nape.turn.deg>30||nape.maxStepMm>3)
      warnings.push('Inspect the abrupt turn or depth change at the back of the neck.')
  }
  return warnings
}

// These crop sizes differ. Rank to pick close-ups for review, never as a
// likeness score. Missing observations stay unknown in the full report.
export function weakestRegions(shared){
  const results=[]
  for(const row of shared){
    function add(region,overlap){
      if(Number.isFinite(overlap))results.push({angle:row.angle,region,overlap})
    }
    bands.forEach((name,i)=>add(name,row.bands[i]))
    const local=row.angle==='Side'?['upperArm','forearm','wrist','palm','fingers']:
      ['leftHand','rightHand','leftFingers','rightFingers']
    for(const name of local)add(name,row[name])
  }
  return results.sort((a,b)=>a.overlap-b.overlap).slice(0,5)
}

async function replay({origin,inputs,out,anime,calibrate,preset}){
  const start=performance.now(),dir=await prepare(out)
  const browser=await chromium.launch({channel:'chrome'})
  try{
    const page=await browser.newPage({viewport:{width:1920,height:1260},serviceWorkers:'block',reducedMotion:'reduce'})
    const errors=await isolate(page,origin)
    await page.goto(origin+'/editor.html?qa=1&motion=off&preset='+preset+'&tab=Body&tool=Params',{waitUntil:'domcontentloaded'})
    await page.waitForFunction(()=>window.humanoit?.model&&!humanoit.loading&&document.documentElement.dataset.ready==='true',null,{timeout:90000})
    await page.evaluate(async({anime,calibrate,preset})=>{
      const ctx=window.humanoit
      if(ctx.s.preset!==preset||!ctx.body.head||ctx.s.engine!=='epic'||ctx.fixed||ctx.s.rig)
        throw Error('Expected a fresh editable Creator body.')
      ctx.edit(s=>Object.assign(s.look,{drawingFit:true,calibrateDrawings:calibrate,clothing:false,hair:'none',
        renderStyle:'anime',animeFace:anime,shade:'studio'}))
      await ctx.dom.references.openOrClose()
    },{anime,calibrate,preset})
    for(const {angle,file} of inputs){
      const pending=page.waitForEvent('filechooser')
      await page.locator('.ref-image[data-angle='+angle+'] .ref-add').click()
      await (await pending).setFiles(file)
      await page.waitForFunction(a=>document.querySelector('.ref-image[data-angle='+a+'] img')?.naturalHeight,angle,{timeout:10000})
    }
    const shot=name=>page.locator('.ref-grid').screenshot({
      path:join(dir,name+'.png'),style:'.toast{visibility:hidden!important}'
    })
    await shot('before')
    const report=await page.evaluate(solve,inputs.map(i=>i.angle))
    for(const row of [report.depth.before,report.depth.after]){
      row.nape=row.nape?measureSection({pointsMm:row.nape,spanMm:10,depthAxis:1}).current:null
    }
    const warnings=check(report)
    await shot('fit')
    // Closing the board expands the canvas. Let ResizeObserver update the
    // camera aspect before taking the first oblique.
    await page.evaluate(async()=>{
      window.humanoit.dom.references.close()
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
    })
    for(const angle of [115,150]){
      const png=await page.evaluate(async angle=>{
        const ctx=window.humanoit,{camera,orbit}=ctx.stage
        const {photo}=await import('/src/app/photo.js')
        ctx.view.focus('full','front',false)
        camera.position.sub(orbit.target).applyAxisAngle(camera.up,Math.PI*angle/180).add(orbit.target)
        orbit.update()
        return photo(ctx).toDataURL('image/png').split(',')[1]
      },angle)
      await writeFile(join(dir,'rear-'+angle+'.png'),Buffer.from(png,'base64'))
    }
    if(errors.length)throw Error(errors.join('\n'))
    return {...report,warnings,anime,calibrate,bands,weakestRegions:weakestRegions(report.shared),
      elapsedSeconds:(performance.now()-start)/1000}
  }finally{await browser.close()}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const opts=options(process.argv.slice(2),process.env.HUMANOIT_URL)
    const report=await replay(opts)
    const output=join(opts.out,'report.json')
    await writeFile(output,JSON.stringify(report,null,2)+'\n',{flag:'wx',mode:0o600})
    console.log(output,report.elapsedSeconds.toFixed(1)+'s',report.warnings)
    console.table(report.weakestRegions)
    const rounded=v=>Number.isFinite(v)?(+v.toFixed(2)||0):null
    console.table(['before','after'].map(stage=>{
      const {torso:t,nape:n}=report.depth[stage]
      return {stage,chestLeadMm:rounded(t?.chestLeadMm),midlineLeadMm:rounded(t?.midlineLeadMm),
        bladeRecessMm:rounded(t?.bladeRecessMm),lumbarRecessMm:rounded(t?.lumbarRecessMm),napeTurnDeg:rounded(n?.turn.deg)}
    }))
    const side=report.depth.after.sideChest
    if(side)console.table(['front','back'].map(edge=>({edge,n:side[edge].n,fittedMaeMm:rounded(side[edge].meanAbsMm)})))
    console.table(report.depth.probes.map(p=>{
      const {front,back}=p.sideChest??{}
      return {id:p.id,step:p.delta+p.unit,chestDeltaMm:rounded(p.chestLeadDeltaMm),
        midlineDeltaMm:rounded(p.midlineLeadDeltaMm),bladeDeltaMm:rounded(p.bladeRecessDeltaMm),
        lumbarDeltaMm:rounded(p.lumbarRecessDeltaMm),foldRisk:p.foldRisk,
        frontN:front?.n,frontPairedN:front?.paired.n,frontMaeDeltaMm:rounded(front?.paired.deltaMaeMm),
        backN:back?.n,backPairedN:back?.paired.n,backMaeDeltaMm:rounded(back?.paired.deltaMaeMm)}
    }))
  }catch(e){console.error(e.message);process.exitCode=1}
}
