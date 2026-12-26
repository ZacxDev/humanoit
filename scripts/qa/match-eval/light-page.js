// Called only in disposable eval contexts after the ordinary drop finishes.
import {matchImage,defaults} from '../../../src/app/match-image/index.js'
import {probeView} from '../../../src/app/auto-align/probe-view.js'
import {detect} from '../../../src/app/auto-align/detect.js'
import {render,trimFace} from './diagnostics.js'
import {controls} from './probe-path.js'
import {group,measure,support} from './light-score.js'

async function hash(bytes){
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('')
}
async function frozen(ctx){
  const {figure}=ctx.stage
  const digest=await controls(ctx.s)
  digest.mesh=await hash(figure.mesh.geometry.attributes.position.array)
  digest.pigment=await hash(figure.mesh.geometry.attributes.pigment.array)
  if(figure.studio?.view)digest.strands=await hash(figure.studio.view.fibers.out)
  return digest
}

export async function evaluateLight({bytes,crop,mode}){
  const ctx=window.humanoit
  let blob=new Blob([new Uint8Array(bytes)],{type:'image/jpeg'})
  if(crop){
    const bmp=await createImageBitmap(blob),[x,y,w,h]=crop
    const c=Object.assign(document.createElement('canvas'),{width:Math.round(w*bmp.width),height:Math.round(h*bmp.height)})
    c.getContext('2d').drawImage(bmp,-x*bmp.width,-y*bmp.height)
    bmp.close()
    blob=await new Promise(r=>c.toBlob(r,'image/png'))
  }
  let found,camera
  const run=await matchImage(ctx,new File([blob],'photo.png',{type:blob.type}),{
    ...defaults,detect:async image=>(found=await defaults.detect(image)),
    compute:async(c,pairs,face,scope,options)=>{
      const fit=await defaults.compute(c,pairs,face,scope,options)
      if(face&&scope==='face'&&pairs[0].angle==='Front'&&fit.outcome?.state)
        camera=fit.outcome.placements?.[0]?.[1]?.camera??null
      return fit
    }
  })
  const out={before:await frozen(ctx),fitCompleted:!!run}
  if(mode==='control')return out
  if(camera===undefined||!run?.steps?.some(r=>r.step.region==='face'&&r.applied))return {...out,skip:'no front fit'}
  if(!found?.segment?.data||!found.hair?.data)return {...out,skip:'missing photo masks'}
  const photo={pixels:found.face.photo,points:found.face.points,retry:found.face.retry,skin:found.segment,hair:found.hair}
  await study(ctx,photo,camera,out)
  out.after=await frozen(ctx)
  out.drift=JSON.stringify(out.before)!==JSON.stringify(out.after)
  return out
}

export async function study(ctx,photo,camera,out){
  const {stage}=ctx,{renderer,figure,scene,quality,model}=stage
  const w=640,h=768,view=probeView(ctx,model,camera,w,h)
  const canvas=Object.assign(document.createElement('canvas'),{width:w,height:h})
  const g=canvas.getContext('2d',{willReadFrequently:true})
  const base={...stage.look,shade:'studio'}
  renderer.setDrawingBufferSize(w,h,1)
  function display(){
    // An offscreen target forces qualityPipeline into its raw branch.
    renderer.setRenderTarget(null)
    view.userData.studioViewport=false
    renderer.shadowMap.needsUpdate=true
    quality.draw(scene,view,stage.orbit,stage.pipeline.look,true)
    g.clearRect(0,0,w,h)
    g.drawImage(renderer.domElement,0,0)
    return g.getImageData(0,0,w,h)
  }
  function reference(showHair){
    stage.update(model,{...base,showHair,fixedGround:true})
    const direct=render(ctx,figure,view)
    return {...direct,display:display()}
  }
  const hidden=reference(false)
  const shown=reference(base.showHair!==false)
  const face=await detect(shown.canvas,true)
  if(!face.points){out.skip=face.error??'render detection';return}
  for(const r of [shown,hidden]){
    trimFace(r.skin,face)
    r.points=face.points;r.retry=face.retry
  }
  out.processing=quality.stats.processing
  out.pipeline=stage.pipeline.id
  out.hair=base.hair
  const grid=support(photo,shown,hidden)
  out.ids=grid.ids
  out.coverage=grid.coverage
  out.nose=grid.nose.length
  if(!grid.ok){out.skip='insufficient common skin';return}
  const test=image=>measure(grid,image,1)
  const train=image=>measure(grid,image,0)
  out.scores={studio:test(shown.pixels),display:test(shown.display),
    studioHidden:test(hidden.pixels),displayHidden:test(hidden.display)}
  out.group=group(out.scores.display.sites)
  const trials=[],cache=new Map()
  function read(settings){
    const key=JSON.stringify(settings)
    if(cache.has(key))return cache.get(key)
    let image=shown.display
    if(Object.keys(settings).some(k=>settings[k]!== (base[k]??0))){
      stage.update(model,{...base,...settings,fixedGround:true})
      image=display()
    }
    const fit=train(image)
    const row={settings,fit,image}
    cache.set(key,row)
    trials.push({settings,fit})
    return row
  }
  // Match the wizard lighting-only pass's broad turn seeds. The softbox
  // preset couples penumbra, power and tint. No skin or head controls.
  const best=(rows,loss)=>rows.reduce((a,b)=>loss(b.fit)<loss(a.fit)?b:a)
  const pattern=m=>m.gradient+m.relative
  const loss=m=>m.light+.5*m.gradient
  const ev=settings=>best([0,-.5,.5,-1,1].map(v=>read({...settings,exposure:(base.exposure??0)+v})),loss)
  const exposure=ev({})
  const seeds=[]
  for(const light of new Set([base.light,'softbox']))for(const turn of [0,45,-45,90,-90]){
    seeds.push(read({light,lightAngle:((base.lightAngle??0)+turn+540)%360-180}))
  }
  let rig=best(seeds,pattern)
  for(const [field,values] of [['fillPower',[50,150]],['keyElevation',[18,48]]]){
    rig=best([rig,...values.map(v=>read({...rig.settings,[field]:v}))],pattern)
  }
  const winner=best([exposure,ev(rig.settings)],loss)
  out.trials=trials
  out.selected={exposure:exposure.settings,fit:winner.settings}
  out.scores.exposure=test(exposure.image)
  out.scores.fit=test(winner.image)
}
