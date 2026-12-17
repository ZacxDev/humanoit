import {fitProfile} from './fit-profile.js'
import {fitGlutes} from './fit-glutes.js'
import {fitNeck} from './fit-neck.js'
import {supportFeet} from './contact.js'
import {improvesOutline} from './silhouette.js'
import {bodyControls,poseControls,seedPose,seedArms} from './controls.js'
import {solve} from './solve.js'
import {coversLimbs} from './visible.js'

// Block coordinate fit. Each camera has its own nuisance parameters.
// The stance, measurements and contact constraints are shared by all views.
export async function fitBody(ctx,original,views,modes,progress,{visibleJoints}={}){
  const results=[],glutesOnly=modes.includes('glutes')
  const scores=m=>views.map(v=>v.score(m))
  const model=s=>ctx.fitIdentity(false,s)
  await progress('Checking stance and projection',true)
  const support=supportFeet(ctx.body,model(original),views)
  // A standard stance moves every limb. Skip it when some are hidden and
  // seed only the visible upper arms instead.
  let state=!modes.includes('pose')?original:coversLimbs(visibleJoints)?seedPose(ctx,original,views):
    seedArms(ctx,original,views,visibleJoints)
  if(!support.valid(model(state)))state=original
  // A photo (visibleJoints) with every limb in view also seeds each arm after
  // the stance, or from the start when no stance keeps the feet planted: a
  // stance moves both arms together, so a mixed pose (one arm down, one
  // raised; walking) kept an arm at the T-stance and the local fit stalled
  // there (eval rows p_walk21, p_full5, david, 2026-12-17).
  // Arm seeds leave the feet where they are, so the support check above holds.
  if(modes.includes('pose')&&visibleJoints&&coversLimbs(visibleJoints))state=seedArms(ctx,state,views,visibleJoints)
  async function calibrate(){
    const m=model(state)
    for(const view of views){
      await progress('Checking '+view.angle.toLowerCase()+' outline')
      view.calibrate(m)
    }
  }
  await calibrate()
  if(state!==original){
    const seeded=scores(model(state))
    if(!improvesOutline(scores(model(original)),seeded)){
      state=original
      await calibrate()
    }
  }
  const baseline=scores(model(original))
  for(const mode of modes){
    if(mode==='glutes')continue
    await progress('Preparing '+mode+' fit',true)
    const m=model(state)
    const before=scores(m)
    const height=m.creatorValues?.[0]
    for(const view of views)view.sample(m)
    const pose=mode==='pose'
    const controls=pose?poseControls(ctx,state,views,support,visibleJoints):bodyControls(ctx,state,m,views)
    // Hold correspondences fixed during each linearization. Re-probe
    // after accepted moves because skinning and body targets are coupled.
    controls.refresh=2
    // Dense overlap is discontinuous at pixel boundaries. It selects
    // between iterates, never enters the finite-difference Jacobian.
    // A temporary loss of overlap can be necessary for coupled moves.
    let best
    controls.valid=(_,candidate)=>support.valid(candidate)
    controls.observe=(state,candidate,x,end)=>{
      const after=scores(candidate)
      if(!improvesOutline(before,after,baseline))return
      const gain=after.reduce((sum,v,i)=>sum+(v==null?0:v-before[i]),0)
      if(!best||gain>=best.gain)best={state,after,end,gain,changed:x.filter(Boolean).length}
    }
    const result=await solve(controls,s=>{
      const m=model(s)
      const residual=views.flatMap(v=>v.measure(m,mode).residual)
      if(controls.prior)residual.push(...controls.prior(m))
      if(pose){
        residual.push(...support.prior(m))
        // Moving the spine affects every point on both arms. Penalize
        // root motion separately from local limb rotation.
        for(const name of ['spine_04','head'])for(let i=0;i<3;i++)
          residual.push(((s.angles[name]?.[i]??0)-(state.angles[name]?.[i]??0))*(name==='head'?.35:.7))
      }
      // A single image scale cannot determine stature. Counteract
      // indirect changes through correlated leg and torso sliders.
      if(!pose&&height!=null)residual.push((m.creatorValues[0]-height)*2)
      return {model:m,residual}
    },(pass,i,n)=>progress('Fitting '+mode+' · pass '+(pass+1)+(n?' · '+(i+1)+'/'+n:'')))
    const {start,count}=result
    const {end=start,after=before}=best??{}
    // A kept arm seed is a change even when no later step was accepted.
    const seeded=pose&&!best?Object.keys(state.angles).filter(k=>
      JSON.stringify(state.angles[k])!==JSON.stringify(original.angles[k])).length:0
    const changed=(best?.changed??0)+Number(pose&&state.pose!==original.pose)+seeded
    results.push({mode,changed,start,end,count,before,after})
    if(best)state=best.state
  }
  const side=views.find(v=>v.angle==='Side')
  if(side?.profileFrame&&ctx.body.engine==='epic'&&!glutesOnly){
    const fit=await fitNeck(ctx.body,state,modes,side,model,scores,support,baseline,progress)
    if(fit){state=fit.state;results.push(fit.info)}
  }
  if(side?.hipFrame&&ctx.body.engine==='epic'&&(modes.includes('body')||glutesOnly)){
    const fit=await fitGlutes(state,ctx.body,side,model,scores,baseline,progress)
    if(fit){state=fit.state;results.push(fit.info)}
  }
  if(ctx.body.engine==='epic'&&modes.includes('body')&&state.custom){
    await progress('Checking the full profile',true)
    const fit=await fitProfile(ctx,state,views,baseline,support,progress)
    if(fit){state=fit.state;results.push(fit.info)}
  }
  return {state,results}
}
