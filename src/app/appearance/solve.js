import {fitLight} from './fit-light.js'
import {fitCheeks} from './cheeks.js'
import {fitBrows} from '../auto-align/fit-brows.js'
import {isRigged} from '../../rig/schema.js'
import {Color} from 'three'
import {projection,probe} from './projection.js'
import {handMask} from './hands.js'
import {detect} from '../auto-align/detect.js'
import {checkedMakeup} from '../../portrait/makeup.js'
import {prepareMakeup} from '../../portrait/makeup-material.js'
import {lashSettings} from '../../portrait/head-properties.js'
import {matchedEyes} from './eye-look.js'
import {clamp,confidence,location,middle,measure,patch,readAtlas,sample,transfer} from './transfer.js'
import {applyAppearance,appearanceModes} from './apply.js'
import {PHOTO_SUN,hex,baseTone,seedSkin,litTexels,litTone,hueFloor,fitOutcome,skinPasses,SKIN_PASSES} from './skin-tone.js'
function eyeColor(data,toPixel){
  const colors=[]
  for(const id of [468,473]){
    if(!data.points[id+4])continue
    const [x,y]=toPixel(data.points[id]),[a,b]=toPixel(data.points[id+1])
    const radius=Math.hypot(x-a,y-b)
    if(radius<4)continue
    for(let j=0;j<40;j++){
      const angle=2*Math.PI*j/40
      const c=sample(data.photo,x+Math.cos(angle)*radius*.67,y+Math.sin(angle)*radius*.67)
      if(c&&c[1]>20&&c[1]<165)colors.push(c)
    }
  }
  if(colors.length<16)return
  const iris=middle(colors),gray=(iris[0]+iris[1]+iris[2])/3
  return hex(iris.map(v=>gray*1.69+(v-gray)*3.35))
}
function estimate(look,atlas,goal,data,toPixel,skinOnly){
  const {faceMap,contrast,shine}=transfer(atlas,goal.cheek)
  const skin=baseTone(goal)
  const texture=clamp((contrast-.009)*18),oil=clamp((shine-.04)*6)
  const redness=clamp((skin[1]/skin[0]-goal.cheek[1]/goal.cheek[0])*7+.2)
  const under=clamp((goal.cheek[1]-goal.under[1])/Math.max(30,goal.cheek[1])+.08)
  const pct=n=>Math.round(100*clamp(n))
  const result={...look,shade:'studio',skinSource:'studio',
    skinMelanin:0,skinWarmth:0,skinOlive:0,skinPheo:18,skinSaturation:100,
    skinFlush:pct(.23+.24*redness),skinEye:pct(.21+under),skinEyeRed:0,skinLidRed:0,skinSun:PHOTO_SUN,
    skinFreckles:4,skinSpots:2,skinMottle:32,skinClusters:pct(texture*.24),
    faceMap,skinMapDepth:102,skinMapRed:72,skinMapSheen:74,skinMapWarm:67,skinMapNose:123,skinMapCheek:115,skinMapOuter:70,
    skinGrain:pct(.34+texture*.79),skinTexture:pct(.56+.4*texture),skinCrevice:pct(.5+.36*texture),skinNormal:pct(.55+.37*texture),
    skinPoreZone:pct(.16+.52*texture),skinCheekOil:pct(.12+oil*.56),skinOilBreak:pct(.24+texture*.59),
    skinRoughness:pct(.58-.12*oil),skinOil:pct(.19+.21*oil),skinZone:pct(.22+.2*oil),skinSpecular:pct(.30+.2*oil),
    ...(skinOnly||look.lipMap?{}:{lipColor:hex(goal.lip.map((x,i)=>x-[28,25,30][i])),lipTint:65,lipFine:76,lipGradient:21,
    lipBounce:55,lipGloss:pct(.45+.34*oil),lipFeather:66,lipCorners:65})}
  // Keep the original eyes, lashes and makeup during every trial render.
  // Reverting them only after the fit changes the shadows it optimizes.
  if(skinOnly)return result
  const eyes=middle(patch(atlas,[34,11,15,6]),.16)
  const line=clamp((goal.cheek[1]-eyes[1])/Math.max(30,goal.cheek[1]))
  result.creatorLashes=lashSettings({...look.creatorLashes,bEnableGrooms:true,Melanin:.35+.56*line,
    UpperLength:.52+.42*line,LowerLength:.58+.42*line,Curl:.54+.37*line,Fan:.54+.31*line,FibreWidth:.56+.44*line})
  const iris=eyeColor(data,toPixel)
  if(iris)matchedEyes(result,iris)
  const make=checkedMakeup(look.creatorMakeup)
  make.Eyes={...make.Eyes,Type:line>.55?'SoftSmokey':line>.3?'ThinLiner':'None',
    PrimaryColor:[...new Color(hex(eyes.map(c=>c*.63))).toArray(),1],
    SecondaryColor:[.011,.005,.004,1],Opacity:.13+.43*line,Edge:.42,SecondaryStrength:.73}
  result.creatorMakeup=make
  return result
}
// skinOnly (the wizard's complexion stage): fit skin colour only. Lips, eyes,
// lashes and makeup keep their current values.
export async function fitColors(ctx,state,pair,data,step,skinOnly){
  const model=ctx.fitIdentity(false,state)
  let test
  try{
    const {uv,toPixel}=projection(ctx,pair,data,model)
    const atlas=readAtlas(uv,data.photo),goal=measure(atlas)
    // The photo's lit skin texels, chosen once; the render is read on the same.
    const hand=handMask(data.hands,toPixel)
    const lit=litTexels(atlas,i=>hand?.(uv.px[i],uv.py[i])?0:confidence(...location(i),atlas[i],goal.cheek))
    goal.lit=hueFloor(litTone(atlas,lit))
    if(goal.cheek[0]<15||goal.cheek[1]<10||goal.chin[0]<15)throw Error('Use a brighter front photo with visible cheeks and chin.')
    await step('Separating pigment and highlights')
    const base=state.look
    let look=estimate(base,atlas,goal,data,toPixel,skinOnly)
    await prepareMakeup(look.creatorMakeup)
    await step('Measuring the studio render')
    test=probe(ctx,pair.item(),uv)
    // Skin is read without hair, as the portrait sampler does: a fringe over
    // the render's forehead is not skin.
    const read=look=>test.read({...look,showHair:false},model,a=>({...measure(a),lit:litTone(a,lit)}))
    return await fitSkin(state,goal,look,read,step,skinOnly||!!base.lipMap)
  }finally{test?.dispose()}
}

// The skin loop's wiring, after the photo is measured: read(look) renders a
// look and returns its zone colours (fitColors reads the studio probe). The
// loop starts from the estimated look with the photo's seed skin (seedSkin),
// and its best pass is applied only if it beats the unmatched render
// (fitOutcome, judged at the loop's reach); otherwise the state is returned
// as given. keepLips leaves the lip colour out of the loss and the loop.
export async function fitSkin(state,goal,look,read,step,keepLips=!!state.look.lipMap){
  const base=state.look
  const initial=read({...base,shade:'studio'})
  if(initial.cheek.every(v=>v<12)||initial.chin.every(v=>v<12))
    throw Error('Unable to measure the skin. Check Studio lighting and textures.')
  const best=await skinPasses(goal,read,{...look,skin:seedSkin(goal)},keepLips,pass=>
    step((keepLips?'Matching skin · ':'Matching skin and lips · ')+(pass+1)+' / '+SKIN_PASSES))
  const {improved,start,end}=fitOutcome(goal,initial,best,keepLips)
  await step('Checking appearance')
  return {state:improved?{...state,look:best.look}:state,info:{
    changed:improved?1:0,start,end,scale:best.scale,goal,initial,measured:improved?best.measured:initial,
    reason:improved?undefined:'Color fit did not improve.'}}
}

// Fit the chosen layers on a detached state without committing. `data` is a
// face detection of the pair's photo; `step` reports progress and throws to
// cancel. Shared by the Reference board and the viewport photo match.
export async function computeAppearance(ctx,state,pair,data,mode,step){
  const info={}
  async function apply(key,promise){
    const result=await promise
    info[key]=result.info
    if(result.info.changed)state=result.state
  }
  // 'complexion' and 'lighting' are the wizard's narrower skin and light stages.
  const colors=mode==='skin'||mode==='complexion'
  if(mode==='light'||mode==='lighting')await apply('light',fitLight(ctx,state,pair,data,step,mode==='lighting'))
  if(mode==='all'||mode==='cheeks'){
    const {uv}=projection(ctx,pair,data,ctx.fitIdentity(false,state))
    const test=probe(ctx,pair.item(),uv)
    try{await apply('cheeks',fitCheeks(ctx,state,readAtlas(uv,data.photo),test,step))}
    finally{test.dispose()}
  }
  if(mode==='all'||colors)await apply('skin',fitColors(ctx,state,pair,data,step,mode==='complexion'))
  // Evaluate strand contrast against the actual fitted skin.
  if(mode==='all'||mode==='brows')await apply('brows',fitBrows(ctx,state,data,step))
  return {state,info,mode}
}

// Work on a single detached identity. Reproject color after tissue fitting
// so a stored freckle stays on its final patch of skin. Commit only once.
export async function solveAppearance(ctx,pair,mode='skin'){
  if(ctx.loading||ctx.pending)return
  if(!pair.item())return ctx.notify('Add a front face reference first.',true)
  if(ctx.motion.active||ctx.comparing)return ctx.notify('Stop playback and close Compare first.',true)
  const original=ctx.s
  if(!appearanceModes.includes(mode))throw Error('Unknown appearance layer.')
  const colors=mode==='skin'||mode==='complexion'
  if(!colors&&(isRigged(original)||!original.head))
    return ctx.notify('Identity locked. Select Skin only to fit colors.',true)
  let cancelled=false
  const cancel=e=>{if(e.key==='Escape'){e.stopImmediatePropagation();cancelled=true}}
  const step=async label=>{
    ctx.dom.busy.textContent=label+' · Esc to cancel'
    await new Promise(r=>setTimeout(r,16))
    if(cancelled||ctx.s!==original)throw new DOMException('Cancelled','AbortError')
  }
  const fit=await ctx.task('Reading front reference…',async()=>{
    window.addEventListener('keydown',cancel,true)
    try{
      const data=await detect(pair.layer.querySelector('img'),true,pair.item().flip)
      if(data.error)throw Error(data.error)
      await step('Projecting the fitted face')
      const fit=await computeAppearance(ctx,ctx.snapshot(),pair,data,mode,step)
      await step('Checking fitted layers')
      return fit
    }catch(e){
      if(e.name==='AbortError')return {cancelled:true}
      throw e
    }finally{
      window.removeEventListener('keydown',cancel,true)
      ctx.draw()
      ctx.stage.render()
    }
  })
  if(!fit||original!==ctx.s)return
  if(fit.cancelled)return ctx.notify('Appearance solve cancelled.')
  const {info}=fit
  const changes=Object.entries(info).filter(([,result])=>result.changed)
  if(changes.length){
    ctx.edit(s=>{applyAppearance(s,fit)},'commit',{panel:true})
    if(original!==ctx.s)return
    const unchanged=Object.keys(info).filter(k=>!info[k].changed)
    ctx.notify('Fitted '+changes.map(([key])=>key).join(', ')+(unchanged.length?' · Unchanged '+unchanged.join(', '):'')+' · Undo to restore')
  }else ctx.notify(Object.values(info).map(i=>i.reason).filter(Boolean).join(' ')||'No reliable improvement.')
  return {...info.skin,layers:info}
}
