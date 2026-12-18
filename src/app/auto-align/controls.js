import {sliders,adjusted,protectedPoints,displaced,motionGuard} from '../../precision/solve/parameters.js'
import {folded} from '../../precision/solve/step.js'
import {pinned,fitBounds} from '../fit-targets.js'
import {momentumPoseControls} from '../models.js'
import {observedKeys,coversLimbs} from './visible.js'

export function faceControls(ctx,state,model,views,scope){
  const rig=ctx.body.head
  const front=views.some(v=>v.angle==='Front'),profile=views.some(v=>v.angle!=='Front')
  const start=model.head.anchor.slice(),pins=protectedPoints(rig,state.head)
  const safe=motionGuard(rig,ctx.body,state.head,true)
  // Only include fields with visible anchors. Dental, pivot, expression
  // and groom channels stay untouched by a two-dimensional likeness fit.
  const extra=new Set([
    'upperWidth','taper','jawSlope','jawSet','columellaTilt','browPeakY','browInnerY','browOuterY',
    'lidUpper','lidLower','innerCanthus','outerCanthus','canthalSpan',
    'jawFlare','chinFloor','mentalPad','upperLipSpan','upperEversion'
  ])
  if(views.some(v=>v.outline)&&['face','shape'].includes(scope)){
    if(views.some(v=>v.angle==='Front'&&v.outline?.samples.some(s=>s.observed))){
      for(const key of ['templeCurve','hollow','cheekLift','malarShelf'])extra.add(key)
    }
    for(const key of ['angleSpan','jawBorder','masseter','chinSquare','preJaw','lowerPad','cheekPeak',
      'boneSpan','boneRamus','boneAngle','boneChinHeight','jowlPad','mandibleBow','chinPoint','chinRise','chinBaseArc','gonialAngle','ramusHeight'])extra.add(key)
    if(profile)for(const key of ['maxillaDepth','midfaceLength','mandibleDepth','jawPitch','underJaw',
      'boneBody','boneChinDepth','mandibleAdvance','submentalPad','submentalCurve','chinTilt','chinPad','chinFold','throatSet','neckJunction','ramusLean',
      'glabellaDepth','foreheadPlane','dorsum','supratip','tipRound','tipLift','tipBase','noseBase',
      'nasalDrop','septum','philtrumSlope','upperRoll','lowerRoll'])extra.add(key)
  }
  const params=sliders(state.head).filter(p=>{
    if(scope==='eyes'&&p.region!=='Eyes'||scope==='mouth'&&p.region!=='Mouth')return false
    if(!front&&/width|span|space|eyeTilt|taper/i.test(p.key))return false
    if(!profile&&/Depth|Projection|jawSet|bridge/.test(p.key))return false
    return p.shape||extra.has(p.key)
  }).map(p=>({...p,lo:Math.max(-55,p.lo),hi:Math.min(55,p.hi)}))
  return {params,probe:5,penalty:.004,iterations:5,quantum:1,
    change:x=>({...state,head:adjusted(state.head,params,x)}),
    valid:(s,m)=>!pins.some(i=>displaced(start,m.head.anchor,i))&&
      !folded(ctx.body.triangles,start,m.head.anchor)&&safe(s.head)}
}

function bounded(value,min,max,unit,limit){
  return {lo:Math.max(-limit,(min-value)/unit),hi:Math.min(limit,(max-value)/unit),
    value:d=>Math.min(max,Math.max(min,+(value+d*unit).toFixed(2)))}
}

export function bodyControls(ctx,state,model,views){
  const epic=state.engine==='epic'
  const marks=new Set(views.flatMap(v=>v.marks.map(m=>m.key)))
  const regions=views.flatMap(v=>v.spans.map(s=>s.region))
  const ids=new Set()
  const add=(key,id)=>ids.add(epic?key:id)
  const has=k=>marks.has(k)||marks.has(k+1)
  if(marks.has(11)&&marks.has(12))add(21,'shoulders')
  if(has(13)&&has(11))add(15,'armLength')
  if(has(15)&&has(13))add(16,'armLength')
  if(has(23)&&has(27))add(6,'legLength')
  if(has(11)&&has(23))add(20,'torsoLength')
  if(has(25)&&has(23)&&!epic)ids.add('thighLength')
  for(const region of regions){
    if(region.startsWith('torso')){
      const t=Number(region.slice(5))
      if(t<.36)add(1,'chest')
      else if(t<.5)add(3,'depth')
      else if(t<.71)add(4,'waist')
      else if(t<.9)add(8,'seat')
      else add(7,'hips')
    }else if(region.startsWith('arm'))add(17,'upperArms')
    else if(region.startsWith('forearm'))add(25,'forearms')
    else if(region.startsWith('thigh'))add(11,'thighs')
    else if(region.startsWith('calf'))add(13,'calves')
  }
  const params=[]
  for(const c of ctx.body.controls){
    const id=c.id
    if(!ids.has(id)||epic&&pinned(state,id))continue
    const initial=state.targets[id]??(model.creatorValues??model.values)[id]
    if(!Number.isFinite(initial))continue
    const {min,max}=epic?fitBounds(initial,ctx.bounds[id]):c
    const unit=epic?Math.min(.35,(max-min)/90):2
    if(unit>0)params.push({id,...bounded(initial,min,max,unit,epic?25:30)})
  }
  return {params,probe:6,penalty:.004,iterations:4,quantum:epic?.5:1,
    change(x){
      const targets={...state.targets}
      const estimates={...state.fitTargets}
      x.forEach((d,i)=>{
        if(!d)return
        const p=params[i]
        targets[p.id]=p.value(d)
        if(epic)estimates[p.id]=targets[p.id]
      })
      return {...state,targets,...(epic&&x.some(Boolean)?{fitTargets:estimates}:{}),solved:x.some(Boolean)?null:state.solved}
    }}
}

// Photo fits (a visibleJoints set) keep the arms anatomical and in front.
// A front photo cannot see depth: upper-arm axis 2 swings the arm forward
// (< 0) or back (> 0) with the same 2D image, so little backward swing is
// allowed. The elbow flexes on lowerarm axis 2 (< 0, hand comes forward);
// lowerarm axis 1 bends the forearm within the frontal plane, which from a
// hanging arm drives the hand into the torso, so it stays small. Absolute
// local degrees on the Epic rig, measured by probing the joints.
export const photoArmRanges={upperarm:[null,null,[-90,20]],lowerarm:[null,[-15,15],[-150,5]]}
const armSides=['_l','_r']

// Front surface of the torso (max z per 5 cm height band, |x| < 0.12 m) of a
// model, so a hand can be kept in front of it. Read at once: models share
// buffers.
export function torsoFront(m){
  const bands=new Map(),positions=m.positions??[]
  for(let i=0;i<positions.length;i+=3){
    const x=positions[i],y=positions[i+1],z=positions[i+2]
    if(Math.abs(x)>=.12)continue
    const k=Math.round(y/.05)
    if(!(bands.get(k)>=z))bands.set(k,z)
  }
  return y=>bands.get(Math.round(y/.05))
}
// A detected hand over the torso rests on it: its knuckles may not float
// more than REST in front of the surface (0.05 m; the knuckle joints sit
// about 1-2 cm inside the back of the hand).
export const REST=.05
// A hand on the chest reaches the shoulder side: wider than the torso band.
export const REST_WIDTH=.25
export function handRest(ctx,m,front,sides){
  const out=[]
  for(const side of sides)for(const name of ['index_01','pinky_01','middle_03']){
    const j=3*ctx.body.jointNames.indexOf(name+side)
    if(j<0)continue
    const x=m.joints[j],y=m.joints[j+1],z=m.joints[j+2],f=front(y)
    out.push(f==null||Math.abs(x)>=REST_WIDTH?0:Math.max(0,z-f-REST)*400)
  }
  return out
}

// Residuals for hands behind the torso surface while inside its width.
export function handDepth(ctx,m,front,sides,margin=.03){
  const out=[]
  for(const side of sides){
    const j=3*ctx.body.jointNames.indexOf('hand'+side)
    if(j<0)continue
    const x=m.joints[j],y=m.joints[j+1],z=m.joints[j+2],f=front(y)
    out.push(f==null||Math.abs(x)>=.16?0:Math.max(0,f+margin-z)*400)
  }
  return out
}

export function poseControls(ctx,state,views,support,visibleJoints){
  const params=[],epic=state.engine==='epic'
  const seen=observedKeys(views,visibleJoints)
  // Mirrored edits suit hand posing; a photo's two arms differ.
  const photo=!!visibleJoints
  const mirror=epic&&ctx.poseMirror&&!photo
  // Sides with detected hand knuckles (photo match).
  const handed=new Set(views.flatMap(v=>v.marks.filter(m=>m.hand).map(m=>'_'+m.hand)))
  // Unobserved depth can trade against projected limb length. Penalize
  // introducing a depth difference between ankles in a standing pose.
  const names=ctx.body.jointNames
  const feet=(epic?['foot_l','foot_r']:['l_foot','r_foot']).map(k=>names.indexOf(k)*3)
  const stride=m=>m.joints[feet[0]+2]-m.joints[feet[1]+2]
  const initialStride=stride(ctx.fitIdentity(false,state))
  const standing=views.some(v=>{
    const ankle=k=>v.marks.find(r=>r.key===k)?.photo
    return v.angle!=='Side'&&ankle(27)&&ankle(28)&&Math.abs(ankle(27).y-ankle(28).y)<.035
  })&&Math.abs(initialStride)<.08&&feet.every(i=>i>=0)

  function add(id,limit,ranges){
    const keys=mirror&&id.endsWith('_l')?[id,id.slice(0,-1)+'r']:[id]
    for(let axis=0;axis<3;axis++){
      const start=keys.map(k=>state.angles[k]?.[axis]??0)
      const [min,max]=ranges?.[axis]??[-180,180]
      const lo=Math.max(-limit,...start.map(v=>min-v)),hi=Math.min(limit,...start.map(v=>max-v))
      if(lo<=0&&hi>=0)params.push({lo,hi,set(angles,d){
        keys.forEach(k=>{
          const a=angles[k]=[...(angles[k]??[0,0,0])]
          a[axis]=Math.max(-180,Math.min(180,+(a[axis]+d).toFixed(2)))
        })
      }})
    }
  }
  if(epic){
    if([11,12,23,24].every(i=>seen.has(i)))add('spine_04',10)
    // Sagittal posture is only observed in profile. Counter-rotate the
    // thighs for pelvic tilt and the ribcage for lumbar bending.
    // The chain counter-rotates both thighs, so it needs the legs in view.
    if(views.some(v=>v.angle==='Side')&&seen.has(23)&&seen.has(11)&&coversLimbs(visibleJoints)){
      for(const chain of [
        {pelvis:1,thigh_l:-1,thigh_r:-1,spine_01:-1},
        {spine_01:.55,spine_02:.45,spine_03:-.65,spine_04:-.35}
      ]){
        params.push({lo:-5,hi:5,set(angles,d){
          for(const [name,weight] of Object.entries(chain)){
            const a=angles[name]=[...(angles[name]??[0,0,0])]
            a[2]=Math.max(-180,Math.min(180,+(a[2]+d*weight).toFixed(2)))
          }
        }})
      }
    }
    if(seen.has(0))add('head',16)
    for(const [i,suffix] of ['_l','_r'].entries()){
      if(mirror&&i)continue
      const has=k=>seen.has(k+i)||mirror&&seen.has(k+1)
      if(has(13))add('upperarm'+suffix,95,photo&&photoArmRanges.upperarm)
      if(has(15)&&has(13))add('lowerarm'+suffix,80,photo&&photoArmRanges.lowerarm)
      // A detected hand (knuckle rows) also turns the wrist.
      if(photo&&handed.has(suffix)&&has(15))add('hand'+suffix,70)
      if(has(25))add('thigh'+suffix,55)
      if(has(27)&&has(25)){
        add('calf'+suffix,55)
        if(support?.planted)add('foot'+suffix,30)
      }
    }
  }else for(const [id] of momentumPoseControls){
    if([55,58,64,67].includes(id))continue
    const key=id<34?11:id<44?14:id<51?13:id<60?26:25
    if(!seen.has(key))continue
    const param=bounded(state.angles[id]??0,-90,90,1,id<34?18:80)
    params.push({...param,set:(a,d)=>a[id]=param.value(d)})
  }
  const fitted=photo&&epic?armSides.filter((_,i)=>seen.has(13+i)):[]
  const resting=fitted.filter(side=>handed.has(side))
  const front=fitted.length?torsoFront(ctx.fitIdentity(false,state)):null
  return {params,probe:2,penalty:.025,iterations:7,quantum:epic?.1:1,
    prior:m=>[...standing?[(stride(m)-initialStride)*65]:[],...front?handDepth(ctx,m,front,fitted):[],
      ...front&&resting.length?handRest(ctx,m,front,resting):[]],
    change(x){
      const angles={...state.angles}
      x.forEach((d,i)=>{if(d)params[i].set(angles,d)})
      return {...state,angles}
    }}
}

// For a large mismatch start from the closest standard stance before
// fitting rotations. Never replace hand-authored offsets or a partial pose.
export function seedPose(ctx,state,views){
  if(state.poseOffsets||Object.keys(state.angles).length||Object.keys(state.translations).length||
    !views.some(v=>v.angle!=='Side'&&v.marks.filter(r=>!r.vertex).length>=12))return state
  function cost(candidate){
    const m=ctx.fitIdentity(false,candidate)
    return views.flatMap(v=>v.measure(m,'pose').residual).reduce((n,r)=>n+r*r,0)
  }
  const start=cost(state)
  let best=state,lowest=start
  if(start<600)return state
  for(const pose of ['relaxed','a','t','contrapposto','stride','reach','squat']){
    if(pose===state.pose||!ctx.body.poses[pose])continue
    const candidate={...state,pose},loss=cost(candidate)
    if(loss<lowest){best=candidate;lowest=loss}
  }
  return lowest<start*.6?best:state
}

// A head-and-shoulders photo cannot use a standard stance (it moves the
// hidden legs too), and from a T stance the local fit stalls: the first step
// barely changes the outline and the next linearization makes no progress.
// Seed each visible arm instead, scored by the photo's own 2D arm residual
// (the shoulder→elbow→wrist directions in view.measure) plus the hand-depth
// prior, in stages: lower and swing the upper arm (forward or neutral only),
// then, when the wrist is visible, twist the upper arm and flex the elbow,
// then refine the upper arm again. Only visible arms move.
// Cost per squared degree of upper-arm swing while seeding an arm whose
// wrist is not visible (40 deg costs about 100, a few percent of a typical
// starting residual).
export const SWING_PRIOR=.06
// Twist spans ±90° (was ±60°). On the pose eval (2026-12-17) this moved
// p_hips1, p_raised1c and p_sit3 closer, but the real p_hips1 landmarks fit
// the same with either grid in isolation: no established mechanism.
export const armSeeds={lower:[30,50,70,85],swing:[-40,-20,0,15],twist:[-90,-60,-30,0,30,60,90],flex:[0,-40,-80,-120,-140],
  // Wrist turn (hand axis 2), tried only for an arm with a detected hand.
  hand:[-40,0,40]}
export function seedArms(ctx,state,views,visibleJoints){
  if(state.engine!=='epic')return state
  const seen=observedKeys(views,visibleJoints)
  const sides=armSides.filter((_,i)=>seen.has(13+i))
  if(!sides.length)return state
  const front=torsoFront(ctx.fitIdentity(false,state))
  const handed=sides.filter(side=>views.some(v=>v.marks.some(m=>'_'+m.hand===side)))
  const cost=s=>{
    const m=ctx.fitIdentity(false,s)
    let n=0
    for(const v of views)for(const r of v.measure(m,'pose').residual)n+=r*r
    for(const r of handDepth(ctx,m,front,sides))n+=r*r
    for(const r of handRest(ctx,m,front,handed))n+=r*r
    return n
  }
  const clamp=v=>Math.max(-180,Math.min(180,v))
  // Forward swing is nearly invisible from the front. Where the wrist is not
  // seen either, nothing constrains it: prefer neutral for those arms.
  const unseen=sides.filter(side=>!seen.has(15+armSides.indexOf(side)))
  const swing=angles=>SWING_PRIOR*unseen.reduce((n,side)=>n+(angles['upperarm'+side]?.[2]??0)**2,0)
  const start=cost(state)+swing(state.angles)
  let best=state,lowest=start
  const tryAngles=changes=>{
    const angles={...best.angles}
    for(const [id,values] of Object.entries(changes))angles[id]=values.map(clamp)
    const candidate={...best,angles},loss=cost(candidate)+swing(angles)
    if(loss<lowest){best=candidate;lowest=loss}
  }
  for(const side of sides){
    const upper='upperarm'+side,lower='lowerarm'+side
    const u0=state.angles[upper]??[0,0,0],l0=state.angles[lower]??[0,0,0]
    for(const a of armSeeds.lower)for(const b of armSeeds.swing)tryAngles({[upper]:[u0[0],u0[1]+a,b]})
    if(seen.has(15+armSides.indexOf(side))){
      const [,u1,u2]=best.angles[upper]??u0
      const hand='hand'+side,h0=state.angles[hand]??[0,0,0]
      const turns=handed.includes(side)?armSeeds.hand:[0]
      for(const t of armSeeds.twist)for(const f of armSeeds.flex)for(const r of turns)
        tryAngles({[upper]:[u0[0]+t,u1,u2],[lower]:[l0[0],l0[1],l0[2]+f],...(r?{[hand]:[h0[0],h0[1],h0[2]+r]}:{})})
    }
    const u=best.angles[upper]??u0
    for(const da of [-15,0,15])for(const db of [-15,0,15])tryAngles({[upper]:[u[0],u[1]+da,Math.min(20,u[2]+db)]})
  }
  return lowest<start*.6?best:state
}

export function extremityControls(state,views,mode){
  const sides=new Set(views.flatMap(v=>v.marks.map(m=>m.side).filter(Boolean)))
  const params=[]
  for(const side of sides){
    const id=(mode==='hands'?'hand_':'foot_')+side[0]
    for(const axis of [0,1,2]){
      const value=state.angles[id]?.[axis]??0
      params.push({id,axis,...bounded(value,-180,180,1,mode==='hands'?32:16)})
    }
  }
  return {params,probe:2,quantum:.1,iterations:4,penalty:.02,change(x){
    const angles={...state.angles}
    x.forEach((d,i)=>{
      if(!d)return
      const {id,axis,value}=params[i]
      angles[id]=[...(angles[id]??[0,0,0])]
      angles[id][axis]=value(d)
    })
    return {...state,angles}
  }}
}
