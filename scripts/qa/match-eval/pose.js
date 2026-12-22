// Pose accuracy for the photo-match evaluation. Pure (no DOM, no three).
//
// The pose detector reads the photo and a render of the matched character
// from the photo's own camera (page.js renderPose). Both point sets use
// detect()'s frame: x and y in image heights about the centre, y up, so a
// direction is an isotropic image angle. Every measure is scale- and
// translation-free: a direction, or a position in the shoulders' own frame.
//
// A limb is compared only when both of its end points reach POSE_VISIBLE on
// BOTH the photo and the render. POSE_VISIBLE is the confidence a pose mark
// needs before the fit uses it (features.js jointMarks, .55), so the metric
// scores exactly the limbs the fit could see.
export const POSE_VISIBLE=.55
// MediaPipe pose indices: 11/12 shoulders, 13/14 elbows, 15/16 wrists,
// 23/24 hips, 25/26 knees, 27/28 ankles; even = the subject's right.
export const LIMBS={
  upperArm:[[11,13],[12,14]],
  forearm:[[13,15],[14,16]],
  thigh:[[23,25],[24,26]],
  shin:[[25,27],[26,28]],
}
const SIDES=['l','r']
// The shoulder frame needs a shoulder span of at least this many image
// heights; below it (a side view, a tiny figure) a hand position in shoulder
// widths is noise.
export const MIN_SHOULDER=.02

// The body fit's registration maps a photo point P (image heights about the
// centre, y up) into the lens frame as p = (x + P.x*height, y + (P.y+.5)*height),
// with p = half the lens's NDC (features.js setFrame `transform` and
// projection). This row-major 4x4, applied after the lens's projection, is its
// inverse composed with the photo's own NDC (P.x/(ratio/2), 2*P.y), so a render
// through it lines up with the photo pixel for pixel. An affine map of x and y
// in clip space, so it holds for perspective lenses too.
export function photoFrame({x,y,height},ratio){
  return [1/(height*ratio),0,0,-2*x/(height*ratio), 0,1/height,0,-2*y/height-1, 0,0,1,0, 0,0,0,1]
}

// Draw until two consecutive read-backs agree (at most `max` draws). The
// first draw after the viewport drew can show the figure as the viewport
// left it (frontProbe's stale first frame, PR #10), so a single read is not
// trusted.
export async function stableRead(draw,read,max=5){
  let prev=null,draws=0
  for(;;){
    draw();draws++
    const buf=read()
    if(prev&&buf.length===prev.length&&buf.every((v,i)=>v===prev[i]))return {buf,draws}
    if(draws>=max)return {buf,draws,unstable:true}
    prev=buf
  }
}

const seen=(p,...ks)=>ks.every(k=>(p?.[k]?.confidence??0)>=POSE_VISIBLE)
// Shoulder span in image heights when both shoulders are seen, else null.
const shoulderSpan=p=>seen(p,11,12)?Math.hypot(p[11].x-p[12].x,p[11].y-p[12].y):null
// The shoulder line is a direction only when it spans MIN_SHOULDER: on a side
// view its direction is noise, so no shoulder tilt and no relabel decision.
const shoulderLine=p=>{const w=shoulderSpan(p);return w!=null&&w>=MIN_SHOULDER}
const deg=(dx,dy)=>Math.atan2(dy,dx)*180/Math.PI
const mid=(a,b)=>({x:(a.x+b.x)/2,y:(a.y+b.y)/2})
// Signed smallest difference a-b in (-180, 180].
export function angleDiff(a,b){
  const d=((a-b)%360+540)%360-180
  return d===-180?180:d
}

// Image directions in degrees (0 = image right, 90 = up) of every visible
// limb, plus torso lean (mid-hip to mid-shoulder; 90 = upright) and shoulder
// tilt (subject's right shoulder to left; 0 = level for a front view; null
// under MIN_SHOULDER, see shoulderLine).
export function poseAngles(points){
  if(!points?.length)return null
  const out={}
  for(const [limb,pairs] of Object.entries(LIMBS))pairs.forEach(([a,b],i)=>{
    out[limb+SIDES[i].toUpperCase()]=seen(points,a,b)?deg(points[b].x-points[a].x,points[b].y-points[a].y):null
  })
  if(seen(points,11,12,23,24)){
    const s=mid(points[11],points[12]),h=mid(points[23],points[24])
    out.torsoLean=deg(s.x-h.x,s.y-h.y)
  }else out.torsoLean=null
  out.shoulderTilt=shoulderLine(points)?deg(points[11].x-points[12].x,points[11].y-points[12].y):null
  return out
}

// Each wrist in the shoulders' frame: origin mid-shoulder, x along the
// shoulder line (right shoulder to left), y perpendicular (towards the head
// for a front view), unit = shoulder width. Null when not visible.
export function handPositions(points){
  if(!shoulderLine(points))return null
  const r=points[12],l=points[11],o=mid(l,r)
  const ux=l.x-r.x,uy=l.y-r.y,w=Math.hypot(ux,uy)
  const ex={x:ux/w,y:uy/w},ey={x:-ex.y,y:ex.x}
  const out={}
  for(const [i,k] of [15,16].entries()){
    if(!seen(points,k)){out[SIDES[i]]=null;continue}
    const dx=points[k].x-o.x,dy=points[k].y-o.y
    out[SIDES[i]]={x:+((dx*ex.x+dy*ex.y)/w).toFixed(3),y:+((dx*ey.x+dy*ey.y)/w).toFixed(3)}
  }
  return out
}

// MediaPipe pose pairs (left, right) to swap for a mirrored labelling.
const PAIRS=[[1,4],[2,5],[3,6],[7,8],[9,10],[11,12],[13,14],[15,16],[17,18],[19,20],[21,22],[23,24],[25,26],[27,28],[29,30],[31,32]]
export function swapSides(points){
  const out=points.slice()
  for(const [a,b] of PAIRS){out[a]=points[b];out[b]=points[a]}
  return out
}
// The photo and the render share one camera, so their shoulder lines point
// the same way. Opposite directions mean the detector labelled left and right
// differently on the two (common on back and side views, where it often reads
// a front-facing body): relabel the render to the photo's convention. Either
// shoulder line under MIN_SHOULDER decides nothing: the labels stay as read.
export function alignSides(photo,render){
  if(!shoulderLine(photo)||!shoulderLine(render))return {points:render,swapped:false}
  const dot=(photo[11].x-photo[12].x)*(render[11].x-render[12].x)+(photo[11].y-photo[12].y)*(render[11].y-render[12].y)
  return dot<0?{points:swapSides(render),swapped:true}:{points:render,swapped:false}
}

// Render minus photo, per measure: limb angles in degrees (signed), hand
// positions as the distance in shoulder widths (with both positions), head
// yaw/roll in degrees when both faces were read on the body images.
export function poseScore(photo,render){
  if(!photo?.points?.length||!render?.points?.length)return null
  const {points:rp,swapped}=alignSides(photo.points,render.points)
  render={...render,points:rp}
  const pa=poseAngles(photo.points),ra=poseAngles(rp)
  const out=swapped?{swapped:true}:{}
  for(const k of Object.keys(pa))if(pa[k]!=null&&ra[k]!=null)out[k]=+angleDiff(ra[k],pa[k]).toFixed(1)
  const ph=handPositions(photo.points),rh=handPositions(render.points)
  if(ph&&rh)for(const s of SIDES)if(ph[s]&&rh[s])
    out['hand'+s.toUpperCase()]={d:+Math.hypot(rh[s].x-ph[s].x,rh[s].y-ph[s].y).toFixed(3),photo:ph[s],render:rh[s]}
  if(photo.head&&render.head){
    out.headYaw=+(render.head.yaw-photo.head.yaw).toFixed(2)
    out.headRoll=+(render.head.roll-photo.head.roll).toFixed(2)
  }
  return out
}

// Measure groups for the summary: each pools the left and right samples of
// a row (upperArm = upperArmL and upperArmR) as separate samples.
export const POSE_GROUPS={
  upperArm:['upperArmL','upperArmR'],forearm:['forearmL','forearmR'],thigh:['thighL','thighR'],shin:['shinL','shinR'],
  torsoLean:['torsoLean'],shoulderTilt:['shoulderTilt'],hand:['handL','handR'],headYaw:['headYaw'],headRoll:['headRoll']
}
const magnitude=v=>v==null?null:typeof v==='object'?v.d:Math.abs(v)
const median=a=>{if(!a.length)return null;const s=[...a].sort((x,y)=>x-y),m=s.length>>1;return s.length%2?s[m]:(s[m-1]+s[m])/2}

// Per row: mean |angle error| over the arm limbs (upper arm and forearm,
// both sides) and over every limb, the two numbers a no-regression rule
// can be stated on. Null without a visible limb of that kind.
export function poseRowMeans(p){
  if(!p)return {arms:null,limbs:null}
  const avg=ks=>{const v=ks.map(k=>p[k]).filter(Number.isFinite).map(Math.abs);return v.length?+(v.reduce((a,b)=>a+b,0)/v.length).toFixed(1):null}
  return {arms:avg([...POSE_GROUPS.upperArm,...POSE_GROUPS.forearm]),
    limbs:avg([...POSE_GROUPS.upperArm,...POSE_GROUPS.forearm,...POSE_GROUPS.thigh,...POSE_GROUPS.shin])}
}

// rows: [{key, private, poseUnstable, score:{pose}}]. Median |error| and the
// worst 3 samples per group (private rows excluded by the caller). A row whose
// pose render never settled (poseUnstable) is left out and counted.
export function poseAggregate(all){
  const rows=all.filter(r=>!r.poseUnstable),out={unstable:all.length-rows.length}
  for(const [group,keys] of Object.entries(POSE_GROUPS)){
    const samples=[]
    for(const r of rows)for(const k of keys){
      const v=magnitude(r.score?.pose?.[k])
      if(Number.isFinite(v))samples.push({key:r.key+(keys.length>1?'.'+k.slice(-1).toLowerCase():''),v})
    }
    out[group]={n:samples.length,median:samples.length?+median(samples.map(s=>s.v)).toFixed(group==='hand'?3:1):null,
      worst:[...samples].sort((a,b)=>b.v-a.v).slice(0,3).map(s=>[s.key,s.v])}
  }
  const means=rows.map(r=>poseRowMeans(r.score?.pose))
  for(const k of ['arms','limbs']){
    const v=means.map(m=>m[k]).filter(Number.isFinite)
    out[k+'Mean']={n:v.length,median:v.length?+median(v).toFixed(1):null}
  }
  return out
}

const fmt=v=>v==null?'–':typeof v==='object'?v.d:v
export function poseMarkdown(rows,summary){
  const lines=['','## Pose','',
    `Limb directions on the photo vs a render from the photo's camera, both read by the pose detector; a limb counts only where both ends reach ${POSE_VISIBLE} on both. `+
    'Angles in degrees (render − photo); hand = wrist position in the shoulder frame, distance in shoulder widths; head yaw/roll from the face read on the body images. '+
    'Medians pool both sides.','',
    '| group | n | median |error| | worst 3 |','|---|---|---|---|']
  for(const [g,s] of Object.entries(summary))if(s.worst)lines.push(`| ${g} | ${s.n} | ${s.median??'–'} | ${s.worst.map(([k,v])=>k+' '+v).join(', ')} |`)
  for(const k of ['armsMean','limbsMean'])lines.push(`| row ${k} | ${summary[k].n} | ${summary[k].median??'–'} | |`)
  lines.push('',`Rows whose pose render never settled (unstable, scored but left out of the medians): ${summary.unstable??0}.`)
  const cols=Object.values(POSE_GROUPS).flat()
  lines.push('','| image | '+cols.join(' | ')+' | arms mean | limbs mean |','|'+Array(cols.length+3).fill('---').join('|')+'|')
  for(const r of rows){
    const p=r.score?.pose
    if(!p)continue
    const m=poseRowMeans(p)
    lines.push(`| ${r.key}${r.poseUnstable?' (unstable)':''} | `+cols.map(k=>fmt(p[k])).join(' | ')+` | ${m.arms??'–'} | ${m.limbs??'–'} |`)
  }
  return lines.join('\n')+'\n'
}
