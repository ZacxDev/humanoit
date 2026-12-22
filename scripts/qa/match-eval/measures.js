// Photo-match evaluation measures. Pure (no DOM, no three): the page driver
// (run.mjs) imports this through the dev server, the unit test through node.
//
// Every measure compares the photo with a render of the matched character
// from the photo's own camera, read by the SAME detectors. Points use
// detect()'s frame: x and y in image heights about the centre, y up.
// Pixels: {width, height, data} RGBA, top-down.

const d=(p,a,b)=>Math.hypot(p[a].x-p[b].x,p[a].y-p[b].y)

// Scale-free face ratios, each over the outer eye-corner span (33-263), which
// the face fit leaves to the registration rather than to a shape slider.
export const RATIOS={
  faceWidth:[234,454],      // cheekbone/temple width
  faceHeight:[10,152],      // forehead landmark to chin
  jawWidth:[172,397],       // gonial angles
  chinHeight:[17,152],      // lower lip to chin
  noseLength:[168,2],       // nasion to subnasale
  noseWidth:[129,358],      // alar wings
  mouthWidth:[61,291],      // corners (= eye-open.js mouthSpan)
  upperLip:[0,13],          // upper lip height
}
export function faceRatios(points){
  if(!points||[33,263,...Object.values(RATIOS).flat()].some(i=>!points[i]))return null
  const eyes=d(points,33,263)
  if(!(eyes>0))return null
  return Object.fromEntries(Object.entries(RATIOS).map(([k,[a,b]])=>[k,+(d(points,a,b)/eyes).toFixed(4)]))
}

// Eye opening as eye-open.js reads it (lid gap over corner span, both eyes).
const lids=[[33,133,159,145],[263,362,386,374]]
export function eyeOpen(points){
  if(!points||lids.flat().some(i=>!points[i]))return null
  const v=lids.map(([a,b,t,l])=>d(points,t,l)/d(points,a,b))
  return v.every(Number.isFinite)?+((v[0]+v[1])/2).toFixed(4):null
}

// Head yaw and roll in degrees from MediaPipe's facial transformation matrix
// (column-major 4x4), as classify.js reads them; sign reversed for a
// mirrored retry.
export function headAngles(face){
  const m=face?.matrix
  if(m?.length!==16)return null
  const s=face.retry?-1:1
  return {yaw:+(Math.atan2(m[8],m[10])*180/Math.PI*s).toFixed(2),roll:+(Math.atan2(m[1],m[0])*180/Math.PI*s).toFixed(2)}
}

// ---- Colour ----
const lin=c=>(c/=255)<=.04045?c/12.92:((c+.055)/1.055)**2.4
const f=t=>t>216/24389?Math.cbrt(t):(24389/27*t+16)/116
export function lab([r,g,b]){
  const R=lin(r),G=lin(g),B=lin(b)
  const X=(.4124564*R+.3575761*G+.1804375*B)/.95047
  const Y=.2126729*R+.7151522*G+.0721750*B
  const Z=(.0193339*R+.1191920*G+.9503041*B)/1.08883
  const fx=f(X),fy=f(Y),fz=f(Z)
  return [116*fy-16,500*(fx-fy),200*(fy-fz)]
}
export const chroma=([,a,b])=>Math.hypot(a,b)
export const hue=([,a,b])=>(Math.atan2(b,a)*180/Math.PI+360)%360
// Below this chroma the hue angle is noise (grey, black, white).
export const HUE_MIN_CHROMA=6
export function labDelta(photo,render){
  if(!photo||!render)return null
  const dh=Math.abs(hue(photo)-hue(render)),hueOk=chroma(photo)>=HUE_MIN_CHROMA&&chroma(render)>=HUE_MIN_CHROMA
  return {dL:+(render[0]-photo[0]).toFixed(2),dE:+Math.hypot(render[0]-photo[0],render[1]-photo[1],render[2]-photo[2]).toFixed(2),
    dC:+(chroma(render)-chroma(photo)).toFixed(2),dh:hueOk?+Math.min(dh,360-dh).toFixed(1):null}
}

const median=a=>{if(!a.length)return null;const s=[...a].sort((x,y)=>x-y),m=s.length>>1;return s.length%2?s[m]:(s[m-1]+s[m])/2}
const toPx=(px,p)=>[(.5+p.x/(px.width/px.height))*px.width,(.5-p.y)*px.height]

// Skin: per-channel median Lab of discs on both cheeks, the forehead and the
// chin, radius a tenth of the outer eye span. Cheeks 50/280 sit below the
// eyes and beside the nose, clear of brows, lips and (usually) hair.
export const SKIN_SITES=[50,280,151,199]
export function skinLab(px,points,mask=null){
  if(!px?.data||!points||[33,263,...SKIN_SITES].some(i=>!points[i]))return null
  const [ax,ay]=toPx(px,points[33]),[bx,by]=toPx(px,points[263])
  const r=.1*Math.hypot(bx-ax,by-ay),out=[]
  for(const i of SKIN_SITES){
    const [cx,cy]=toPx(px,points[i])
    for(let v=Math.floor(cy-r);v<=Math.ceil(cy+r);v++)for(let u=Math.floor(cx-r);u<=Math.ceil(cx+r);u++){
      if(u<0||v<0||u>=px.width||v>=px.height||(u-cx)**2+(v-cy)**2>r*r)continue
      if(mask&&mask.data[Math.floor(v*mask.height/px.height)*mask.width+Math.floor(u*mask.width/px.width)])continue
      const k=4*(v*px.width+u);out.push(lab([px.data[k],px.data[k+1],px.data[k+2]]))
    }
  }
  return out.length<20?null:[0,1,2].map(c=>+median(out.map(o=>o[c])).toFixed(2))
}

// Hair: per-channel median Lab of segmented hair pixels within a head box
// (1.5 face widths either side, a face height above landmark 10, down to the
// chin plus two face heights). mask: segmentHair() output in px's frame.
export function hairLab(px,mask,points){
  if(!px?.data||!mask?.data||!points?.[10]||!points[152]||!points[234]||!points[454])return null
  const faceH=points[10].y-points[152].y,faceW=Math.abs(points[454].x-points[234].x),cx=(points[454].x+points[234].x)/2
  const ratio=px.width/px.height,out=[]
  for(let v=0;v<px.height;v++){
    const y=.5-(v+.5)/px.height
    if(y>points[10].y+faceH||y<points[152].y-2*faceH)continue
    for(let u=0;u<px.width;u++){
      const x=((u+.5)/px.width-.5)*ratio
      if(Math.abs(x-cx)>1.5*faceW)continue
      if(!mask.data[Math.floor(v*mask.height/px.height)*mask.width+Math.floor(u*mask.width/px.width)])continue
      const k=4*(v*px.width+u);out.push(lab([px.data[k],px.data[k+1],px.data[k+2]]))
    }
  }
  return out.length<200?null:{lab:[0,1,2].map(c=>+median(out.map(o=>o[c])).toFixed(2)),pixels:out.length}
}

// Hair seen on a side-on or turned-away head: per-channel median Lab of the
// head blob's hair pixels (views.js headBlob on the person segmenter's
// categories; seg in px's frame). Read the same way on the photo and on the
// render from the view camera.
export function viewHairLab(px,seg,headBlob){
  const blob=seg?.data&&px?.data?headBlob(seg):null
  if(!blob)return null
  const out=[]
  for(const i of blob.members){
    if(seg.data[i]!==1)continue
    const u=i%seg.width,v=(i-u)/seg.width
    const k=4*(Math.min(px.height-1,Math.floor((v+.5)*px.height/seg.height))*px.width+Math.min(px.width-1,Math.floor((u+.5)*px.width/seg.width)))
    out.push(lab([px.data[k],px.data[k+1],px.data[k+2]]))
  }
  return out.length<50?null:{lab:[0,1,2].map(c=>+median(out.map(o=>o[c])).toFixed(2)),pixels:out.length}
}

// ---- Region class ----
// One of face | upper | full | back | profile | skip, from classify() output
// and the plan's steps. 'skip' = nothing would be fitted.
export function regionClass(classified,steps=[]){
  if(!classified?.person||!steps.length)return 'skip'
  const {face,view,closeUp,regions,hairView}=classified
  if(face?.band==='profile'||view?.angle==='Side'||hairView?.angle==='Side')return 'profile'
  if(view?.angle==='Back'||hairView?.angle==='Back')return 'back'
  if(closeUp)return 'face'
  if(regions?.legs?.status==='apply')return 'full'
  return 'upper'
}

// The same, as the SET of fits a photo gets: the body class the plan fits
// (upper | full | back | profile) plus 'face' when the face fits run (or
// 'profile' for a profile face). A photo can honestly be a close-up AND an
// upper-body shot; one priority label scores one of the two as wrong.
// steps: planned or executed steps ({region}).
const FACE_STEPS=['head','expression','face','appearance','mouth','hair']
export function regionSet(classified,steps=[]){
  if(!classified?.person||!steps.length)return []
  const {face,view,regions}=classified
  const has=r=>steps.some(s=>s.region===r)
  const out=new Set()
  if(has('body'))out.add(view?.angle==='Back'?'back':view?.angle==='Side'?'profile':regions?.legs?.status==='apply'?'full':'upper')
  if(face&&FACE_STEPS.some(has))out.add(face.band==='profile'?'profile':'face')
  // No face: hair read from a side-on or turned-away head (plan.js).
  if(!face&&classified.hairView&&has('hair'))out.add(classified.hairView.angle==='Back'?'back':'profile')
  return [...out].sort()
}
// A labelled class is met when the set holds it and nothing that contradicts
// it: a face label allows an upper-body fit beside the face, a body label
// allows the face fits beside the body; back and profile allow no frontal face.
export function regionOk(expected,set){
  const body=set.filter(c=>c!=='face')
  if(expected==='skip')return !set.length
  if(expected==='face')return set.includes('face')&&body.every(c=>c==='upper')
  if(expected==='back')return set.length===1&&set[0]==='back'
  if(expected==='profile')return set.includes('profile')&&!set.includes('face')&&body.every(c=>c==='profile')
  return set.includes(expected)&&body.length===1
}

// ---- Reliability ----
// Flags that make a photo-derived target unreliable, and the measures each
// one invalidates. Labelled occluders come from the manifest; the rest from
// the detector's own blendshapes and pose.
export const FLAG_MEASURES={
  glasses:['eyeOpen','faceWidth'],
  sunglasses:['eyeOpen','faceRatios','skin'],
  headwear:['hair','hairLength','faceHeight'],
  hairOverFace:['eyeOpen','faceRatios','skin'],
  beard:['jawWidth','chinHeight','skin'],
  monochrome:['skin','hair'],
  // Lip heights move with the pose; the corner span is what the mouth-width
  // fit itself targets (mouth.js photoMouthRatio), so it stays scored.
  mouthPosed:['upperLip','chinHeight'],
  lipRolled:['upperLip','mouthWidth'],
  turned:['faceRatios'],
  bald:['hair'],
  handOnFace:['faceRatios','skin'],
}
export const MOUTH_POSED=.4,LIP_ROLLED=.35,TURNED=15
export function unreliable(labels=[],face){
  const flags=new Set(labels.filter(l=>FLAG_MEASURES[l]))
  const b=face?.blendshapes??{}
  if(Math.max(b.jawOpen??0,b.mouthSmileLeft??0,b.mouthSmileRight??0)>=MOUTH_POSED)flags.add('mouthPosed')
  if(Math.max(b.mouthRollLower??0,b.mouthRollUpper??0,b.mouthPressLeft??0,b.mouthPressRight??0)>=LIP_ROLLED)flags.add('lipRolled')
  const a=headAngles(face)
  if(a&&Math.abs(a.yaw)>=TURNED)flags.add('turned')
  return [...flags].sort()
}
export function isReliable(measure,flags){
  return !flags.some(f=>FLAG_MEASURES[f]?.some(m=>m===measure||m==='faceRatios'&&measure in RATIOS))
}

import {poseScore,poseAggregate,poseMarkdown} from './pose.js'

// ---- Scoring ----
// One row of errors for an image. photo/render: {points, matrix, retry,
// skin, hair}. Ratios and eye opening as relative error (%); angles in
// degrees (render - photo); colours as labDelta.
export function score({photo,render,expected,got,pose}){
  const set=got.regionSet??null
  const row={region:{expected:expected.region,got:set?set.join('+')||'skip':got.region,ok:set?regionOk(expected.region,set):expected.region===got.region,
    single:got.region,singleOk:expected.region===got.region}}
  if(expected.hairLength)row.hairLength={expected:expected.hairLength,photo:got.hairLength?.photo??null,style:got.hairLength?.style??null,
    photoOk:got.hairLength?.photo==null?null:got.hairLength.photo===expected.hairLength,
    styleOk:got.hairLength?.style==null?null:got.hairLength.style===expected.hairLength}
  if(expected.freckles!=null&&got.freckles!==undefined)row.freckles={expected:expected.freckles,count:got.freckles??0,
    ok:expected.freckles==='none'?!(got.freckles>0):got.freckles>0}
  // Pose: body images, independent of the face render (pose.js).
  const limbs=pose?poseScore(pose.photo,pose.render):null
  if(limbs)row.pose=limbs
  if(!photo?.points||!render?.points)return row
  const rel=(r,p)=>p>0&&Number.isFinite(r)?+(100*(r-p)/p).toFixed(2):null
  const pr=faceRatios(photo.points),rr=faceRatios(render.points)
  if(pr&&rr)for(const k of Object.keys(RATIOS))row[k]=rel(rr[k],pr[k])
  row.eyeOpen=rel(eyeOpen(render.points),eyeOpen(photo.points))
  const pa=headAngles(photo),ra=headAngles(render)
  if(pa&&ra){row.yaw=+(ra.yaw-pa.yaw).toFixed(2);row.roll=+(ra.roll-pa.roll).toFixed(2)}
  row.skin=labDelta(photo.skin,render.skin)
  row.skinRaw=labDelta(photo.skinRaw,render.skin)
  row.hair=labDelta(photo.hair?.lab,render.hair?.lab)
  return row
}

// Side-on and turned-away heads: the photo's hair against the render from
// the view camera, with the fitted look (viewHair) and with the hair colour
// put back to the pre-match one (viewHairBase: doing nothing to the colour).
export function scoreView(row,{photo,render,base}){
  if(!photo?.lab)return row
  if(render?.lab)row.viewHair=labDelta(photo.lab,render.lab)
  if(base?.lab)row.viewHairBase=labDelta(photo.lab,base.lab)
  return row
}

// Scalar measures summarised across images: [key, accessor].
export const SCALARS=[
  ...Object.keys(RATIOS).map(k=>[k,r=>r[k]]),
  ['eyeOpen',r=>r.eyeOpen],['yaw',r=>r.yaw],['roll',r=>r.roll],
  ['skin.dE',r=>r.skin?.dE],['skin.dL',r=>r.skin?.dL],['skin.dh',r=>r.skin?.dh],
  ['skinRaw.dE',r=>r.skinRaw?.dE],['skinRaw.dL',r=>r.skinRaw?.dL],['skinRaw.dh',r=>r.skinRaw?.dh],
  ['hair.dE',r=>r.hair?.dE],['hair.dL',r=>r.hair?.dL],['hair.dh',r=>r.hair?.dh],
  ['viewHair.dE',r=>r.viewHair?.dE],['viewHairBase.dE',r=>r.viewHairBase?.dE],['viewHair.dL',r=>r.viewHair?.dL],
]
// viewHair is a hair measure: the same flags (headwear, bald, monochrome) void it.
const family=k=>k.split('.')[0].replace(/Raw$/,'').replace(/^viewHair(Base)?$/,'hair')
// Median and worst-3 of |error| per scalar, over reliable rows only.
export function aggregate(rows){
  const out={}
  for(const [k,get] of SCALARS){
    const vals=rows.map(r=>({key:r.key,v:get(r.score),reliable:isReliable(family(k),r.flags)}))
      .filter(x=>Number.isFinite(x.v))
    const ok=vals.filter(x=>x.reliable)
    out[k]={n:ok.length,excluded:vals.length-ok.length,median:ok.length?+median(ok.map(x=>Math.abs(x.v))).toFixed(2):null,
      worst:[...ok].sort((a,b)=>Math.abs(b.v)-Math.abs(a.v)).slice(0,3).map(x=>[x.key,x.v])}
  }
  const count=(get)=>{const xs=rows.map(r=>get(r.score)).filter(v=>v!=null);return {ok:xs.filter(Boolean).length,n:xs.length}}
  out.region=count(s=>s.region?.ok)
  out.regionSingle=count(s=>s.region?.singleOk)
  out.hairLengthPhoto=count(s=>s.hairLength?.photoOk)
  out.hairLengthStyle=count(s=>s.hairLength?.styleOk)
  out.freckles=count(s=>s.freckles?.ok)
  out.pose=poseAggregate(rows)
  return out
}

// Spread between two runs of the same sha: max and median |a-b| per scalar.
export function spread(a,b){
  const byKey=new Map(b.map(r=>[r.key,r]))
  const out={}
  for(const [k,get] of SCALARS){
    const ds=a.map(r=>{const o=byKey.get(r.key);const x=get(r.score),y=o&&get(o.score);return Number.isFinite(x)&&Number.isFinite(y)?Math.abs(x-y):null})
      .filter(v=>v!=null)
    out[k]={n:ds.length,max:ds.length?+Math.max(...ds).toFixed(3):null,median:ds.length?+median(ds).toFixed(3):null}
  }
  return out
}

const cell=v=>v==null?'–':typeof v==='object'?JSON.stringify(v):String(v)
export function markdown({sha,rows,summary,noise}){
  const lines=['# Photo match evaluation · '+sha,'',
    'Errors: ratios and eye opening in % of the photo value (render − photo); yaw/roll in degrees; colour as CIELAB ΔE76, ΔL and hue angle Δh (° , blank below chroma '+HUE_MIN_CHROMA+'). '+
    'Medians are of |error| over rows whose photo target is reliable (see flags).','',
    '## Medians','','| measure | n | excluded | median |error| | noise floor (max run-to-run) | worst 3 |','|---|---|---|---|---|---|']
  for(const [k] of SCALARS){const s=summary[k];lines.push(`| ${k} | ${s.n} | ${s.excluded} | ${cell(s.median)} | ${cell(noise?.[k]?.max)} | ${s.worst.map(([key,v])=>key+' '+v).join(', ')} |`)}
  for(const k of ['region','regionSingle','hairLengthPhoto','hairLengthStyle','freckles'])if(summary[k])lines.push(`| ${k} correct | ${summary[k].n} | | ${summary[k].ok}/${summary[k].n} | | |`)
  lines.push('','## Per image','','| image | region exp/got | flags | '+SCALARS.map(([k])=>k).join(' | ')+' | hair len exp/photo/style | freckles exp/count | notes |',
    '|'+Array(SCALARS.length+6).fill('---').join('|')+'|')
  for(const r of rows){
    const s=r.score,h=s.hairLength
    lines.push(`| ${r.key} | ${s.region.expected}/${s.region.got}${s.region.ok?'':' ✗'} | ${r.flags.join(' ')} | `+
      SCALARS.map(([k,get])=>{const v=get(s);return v==null?'–':(isReliable(family(k),r.flags)?v:'('+v+')')}).join(' | ')+
      ` | ${h?[h.expected,h.photo??'–',h.style??'–'].join('/'):'–'} | ${s.freckles?s.freckles.expected+'/'+s.freckles.count:'–'} | ${r.notes??''} |`)
  }
  return lines.join('\n')+'\n'+(summary.pose?poseMarkdown(rows,summary.pose):'')
}

// A report row from one saved run.mjs image result.
export function rowOf(result){
  const {image,errors=[]}=result
  const hair=result.steps?.find(s=>s.region==='hair')?.hair
  // Re-derived from the saved classification and steps, so old runs re-score.
  const got={region:result.region??'error',regionSet:result.classified||result.steps?regionSet(result.classified,(result.planned??result.steps??[]).map(r=>r.region?r:{region:r})):null,
    hairLength:result.steps?{photo:hair?.measure?.length??null,style:hair?.style?.length??null}:null,
    freckles:result.steps?.find(s=>s.region==='appearance')?.freckles?.count}
  const photo=result.found?.face&&result.photo?{...result.found.face,...result.photo}:null
  // Pose: the photo's pose read vs the read of the body render (page.js).
  const pr=result.poseRender
  const pose=result.found?.pose?.points&&pr?.points?{photo:{points:result.found.pose.points,head:headAngles(result.found.face)},
    render:{points:pr.points,head:headAngles(pr.face)}}:null
  // The pose render's read-back count, and whether it never settled
  // (stableRead gave up): such a row is scored but kept out of the pose
  // medians (pose.js poseAggregate). Runs before page.js saved them: null/false.
  return {key:image.key,private:!!image.private,flags:unreliable(image.labels,result.found?.face),seconds:result.seconds,
    poseDraws:pr?.draws??null,poseUnstable:pr?.unstable===true,
    notes:[result.error,...errors.slice(0,1),result.render?.error&&'render: '+result.render.error,result.poseRender?.error&&'pose render: '+result.poseRender.error].filter(Boolean).join('; '),
    score:scoreView(score({photo,render:result.render?.points?result.render:null,expected:image.expect,got,pose}),result.viewHair??{})}
}
