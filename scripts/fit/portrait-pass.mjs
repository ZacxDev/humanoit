// One detached edit per row. Run in the development editor opened by portrait-style.
const modes=['shape','eyes','skin','complexion','brows','lighting','lips','lip-shape','mark']
export function plan(value,mark){
  const steps=value?.split(',')??[]
  if(steps.some(k=>!modes.includes(k))||new Set(steps).size!==steps.length||
    steps.includes('lips')&&steps.includes('lip-shape')||
    steps.includes('skin')&&steps.includes('complexion'))
    throw Error('Choose distinct fit stages: '+modes.join(', ')+'. Use one skin mode and one lip mode.')
  if(steps.includes('mark')!==!!mark)throw Error('Use mark and --mark x,y,radius,amount together.')
  if(!mark)return {steps}
  if(steps.slice(steps.indexOf('mark')+1).some(k=>k==='skin'||k==='complexion'))
    throw Error('Place mark after skin and complexion so that new pigmentation survives.')
  const values=mark.split(',')
  const [x,y,radius,amount]=values.map(Number)
  if(values.length!==4||!values.every(v=>v.trim()&&Number.isFinite(+v))||x<0||y<0||radius<=0||amount<=0||amount>1)
    throw Error('Expected --mark x,y,radius,amount in source pixels with 0 < amount <= 1.')
  return {steps,mark:{x,y,radius,amount}}
}

export async function fitStages({steps,mark,reference,id,profiles}){
  const ctx=window.humanoit
  const {autoAlign}=await import('/src/app/auto-align/index.js')
  const {solveAppearance}=await import('/src/app/appearance/solve.js')
  const {captureFace}=await import('/src/app/face-recipe.js')
  const {facePlacement,slot}=await import('/src/app/reference-data.js')
  // A continuing recipe can bring in makeup and material assets absent
  // from the initial Petite preview. Prepare them before the first draw.
  await ctx.openIdentity(ctx.snapshot())
  async function makePair(angle,url,hash){
    const image=new Image()
    image.src=url
    await image.decode()
    if(angle!=='Front'){
      const {detect}=await import('/src/app/auto-align/detect.js')
      const {profileEdges}=await import('/src/app/auto-align/face-outline.js')
      const data=await detect(image,true)
      if(data.error||!profileEdges(data,angle).length)
        throw Error(angle+' profile edge unavailable. Check the nose direction, crop and background.')
    }
    const layer=document.createElement('div')
    layer.append(image)
    const key=slot(angle,true)
    ctx.s.attachments[key]={id:hash,name:angle,...facePlacement()}
    return {angle,key,layer,image,item:()=>ctx.s.attachments[key]}
  }
  const pair=await makePair('Front',reference,id),{image}=pair
  const pairs=[pair]
  for(const {angle,url,hash} of profiles)pairs.push(await makePair(angle,url,hash))
  ctx.s.head.expression={}
  ctx.s.head.rawExpression={}
  if(ctx.s.head.teeth)delete ctx.s.head.teeth.jawOpen
  ctx.draw()
  const rows=[]
  async function align(scope){
    const selected=scope==='eyes'?[pair]:pairs
    const result=await autoAlign(ctx,selected,true,scope)
    if(selected.some(p=>!result?.views?.some(v=>v.angle===p.angle)))
      throw Error('Could not align every requested view. Check crops and local landmark packages.')
    return result
  }
  const start=performance.now()
  const alignment=await align('photo')
  const alignMs=performance.now()-start
  for(const step of steps){
    const t=performance.now(),before=JSON.stringify(ctx.s.head)
    let info
    if(step==='shape'||step==='eyes')info=await align(step)
    else if(step==='lips'||step==='lip-shape'){
      const {fitPortraitLips}=await import('/src/lips/portrait.js')
      const lip=await fitPortraitLips(ctx,image,{shape:step==='lip-shape'})
      info=lip.info
      if(!info.skipped){
        if(step==='lip-shape')ctx.s.head=lip.head
        Object.assign(ctx.s.look,lip.look)
      }
    }else if(step==='mark'){
      const {detect}=await import('/src/app/auto-align/detect.js')
      const {projection}=await import('/src/app/appearance/projection.js')
      const {pigmentMark}=await import('/scripts/fit/portrait-mark.mjs')
      const data=await detect(image,true)
      if(data.error)throw Error(data.error)
      const {uv}=projection(ctx,pair,data)
      const look=ctx.s.look
      const painted=pigmentMark(look,uv,data.photo,mark,image.naturalWidth,image.naturalHeight)
      look.faceMap=painted.faceMap
      info={changedTexels:painted.changed.length,mark}
    }else{
      const applied=await solveAppearance(ctx,pair,step)
      if(!applied?.layers)throw Error('Unable to fit '+step+'. Check front placement and material selection.')
      info=applied.layers
    }
    ctx.draw()
    const headChanged=before!==JSON.stringify(ctx.s.head)
    if(headChanged&&!['shape','eyes','lip-shape','brows'].includes(step))
      throw Error(step+' unexpectedly changed head controls.')
    rows.push({role:step,recipe:captureFace(ctx.s),info,headChanged,ms:performance.now()-t})
  }
  return {rows,placements:Object.fromEntries(pairs.map(p=>[p.angle,p.item()])),alignment,alignMs}
}

// Review thresholds for a normalized crop. Keep all signed readings, including
// small changes, in the report. A detector can move when the light changes.
export function regressions(parent,current){
  const changes=[]
  for(const [group,threshold] of [['delta',2],['toneDelta',8]]){
    for(const [key,value] of Object.entries(current[group]??{})){
      const prior=parent[group]?.[key]
      if(Number.isFinite(prior)&&Number.isFinite(value)&&Math.abs(value)-Math.abs(prior)>=threshold)
        changes.push({group,key,prior,value})
    }
  }
  return changes
}

// Use the native offline package in the same checkout as the test server.
// Material-only variations share the exact same geometric sweep.
export async function checkMotion(variants,load){
  const {readEpic}=await import('../../src/epic/archive.js')
  const {loadHead}=await import('../../src/head/index.js')
  const {faceSettings}=await import('../../src/head/catalog.js')
  const {readIdentity,sweep}=await import('../precision/expression-sweep.mjs')
  const data=await readEpic(),rig=await loadHead(data)
  await rig.enableCreator()
  const evaluate=head=>rig.apply({positions:data.anchor},head).head.anchor
  const cache=new Map(),reports={}
  for(const variant of variants){
    const head=await readIdentity(rig,await load(variant.face))
    const key=JSON.stringify(head)
    if(!cache.has(key)){
      const start=performance.now()
      const result=sweep(data.triangles,evaluate,faceSettings(head.preset),head)
      reports[variant.role]={preset:head.preset,...result,ms:performance.now()-start}
      cache.set(key,variant.role)
    }
    const role=cache.get(key)
    variant.motion={report:role,flags:reports[role].flags.length}
  }
  return reports
}

// A clean baseline or partial result must not mask a failed final candidate.
export function motionCandidates(variants,steps){
  const start=steps||Number(variants.length>1)
  return variants.slice(start).filter(v=>v.motion.flags===0).map(v=>v.role)
}
