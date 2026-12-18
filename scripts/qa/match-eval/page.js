// Browser side of run.mjs, served by the dev server: run the real photo
// match with instrumented dependencies (to capture the detections and the
// face camera), then render the committed character from that camera and
// read the render with the same detectors.
import * as three from 'three'
import {matchImage,defaults} from '../../../src/app/match-image/index.js'
import {classify} from '../../../src/app/match-image/classify.js'
import {planMatch} from '../../../src/app/match-image/plan.js'
import {detect,detectHead,segmentHair} from '../../../src/app/auto-align/detect.js'
import {cameraForReference} from '../../../src/app/reference-camera.js'
import {scleraWhite,balance} from '../../../src/app/match-image/skin.js'
import {hairColor,browCover} from '../../../src/app/match-image/hair.js'
import {freckleScore} from '../../../src/app/match-image/freckles.js'
import * as M from './measures.js'
import {photoFrame,stableRead} from './pose.js'

// Render the committed character from the body fit's camera and registration,
// at the photo's aspect, and read it with the pose detector (and the face
// detector on the pose head, for head yaw/roll).
async function renderPose(ctx,body,ratio){
  const {renderer,figure,scene}=ctx.stage
  const h=ratio>=1?Math.round(1024/ratio):1024,w=4*Math.round((ratio>=1?1024:1024*ratio)/4)
  const view=cameraForReference()(body.angle,body.camera??undefined,1000,1000,1000,500,500)
  view.projectionMatrix.premultiply(new three.Matrix4().set(...photoFrame(body.placement,w/h)))
  view.projectionMatrixInverse.copy(view.projectionMatrix).invert()
  const model=ctx.fitIdentity(false,ctx.s)
  const surface=new three.WebGLRenderTarget(w,h,{colorSpace:three.SRGBColorSpace,samples:4})
  const canvas=Object.assign(document.createElement('canvas'),{width:w,height:h}),g=canvas.getContext('2d'),frame=g.createImageData(w,h)
  const prev=renderer.getRenderTarget()
  let read
  try{
    read=await stableRead(()=>{
      figure.update(model,{...ctx.s.look,shade:'studio'})
      renderer.setRenderTarget(surface);renderer.clear();renderer.render(scene,view)
    },()=>{const buf=new Uint8Array(w*h*4);renderer.readRenderTargetPixels(surface,0,0,w,h,buf);return buf})
  }finally{renderer.setRenderTarget(prev);surface.dispose();ctx.draw?.()}
  for(let i=0;i<h;i++)frame.data.set(read.buf.subarray(4*w*i,4*w*(i+1)),4*w*(h-1-i))
  g.putImageData(frame,0,0)
  const png=canvas.toDataURL('image/png')
  const pose=await detect(canvas,false)
  if(pose.error)return {png,result:{error:pose.error,draws:read.draws}}
  // detectHead crops with image.naturalHeight, which a canvas lacks.
  const image=new Image();image.src=png;await image.decode()
  const face=await detectHead(image,false,pose).catch(()=>null)
  return {png,result:{draws:read.draws,unstable:!!read.unstable,size:[w,h],
    points:pose.points.map(p=>({x:+p.x.toFixed(5),y:+p.y.toFixed(5),confidence:+p.confidence.toFixed(4)})),
    face:face?.matrix?{matrix:face.matrix,retry:!!face.retry}:null}}
}

// poseOnly: skip the face-scope fits (face shape, appearance, mouth,
// hairstyle) to measure the body and head steps quickly. The body step runs
// first and no later step may write a limb angle (plan.js paths), but the
// render still differs (face shape, look, hair), so the detector's read of it
// moves. Measured on 4 rows in both modes: identical on the 2 with no face
// steps (p_hips1, p_walk21); on the 2 close-ups the arm mean moved +2.3° and
// +3.8° (obama, p_crossed3). Compare pose-only runs with pose-only runs.
export async function evaluate({bytes,type,crop,poseOnly=false}){
  const ctx=window.humanoit
  // Decode, then crop (fractions of the downloaded image) on a canvas.
  let blob=new Blob([new Uint8Array(bytes)],{type})
  if(crop){
    const bmp=await createImageBitmap(blob),[x,y,w,h]=crop
    const c=Object.assign(document.createElement('canvas'),{width:Math.round(w*bmp.width),height:Math.round(h*bmp.height)})
    c.getContext('2d').drawImage(bmp,-x*bmp.width,-y*bmp.height)
    blob=await new Promise(r=>c.toBlob(r,'image/png'))
  }
  const file=new File([blob],'photo.png',{type:blob.type})
  let found,camera=null,faceFit=false,body=null
  let pixels=null
  const deps={...defaults,
    detect:async image=>(found=await defaults.detect(image)),
    pixels:image=>(pixels=defaults.pixels(image)),
    ...(poseOnly?{hairStyles:async()=>[],mouth:null}:{}),
    compute:async(c,pairs,face,scope,o)=>{
      if(poseOnly&&face)return {outcome:{error:'pose-only run'}}
      const r=await defaults.compute(c,pairs,face,scope,o)
      // The body fit's registration and lens (the last body step wins).
      const placement=!face&&r?.outcome?.placements?.find(([key])=>key===pairs[0].key)?.[1]
      if(placement)body={angle:pairs[0].angle,placement:{x:placement.x,y:placement.y,height:placement.height},camera:placement.camera??null}
      // As computeAlign's refine(): the placement's camera, else the pair's own.
      // No camera (no lens estimate) means cameraDefaults, as frontProbe does.
      if(face&&scope==='face'&&pairs[0].angle==='Front'&&r?.outcome?.state){
        faceFit=true
        camera=r.outcome.placements?.find(([key])=>key===pairs[0].key)?.[1]?.camera??pairs[0].item().camera??null
      }
      return r
    }}
  const toasts=[],notify=ctx.notify
  ctx.notify=(...a)=>{toasts.push(String(a[0]));return notify.apply(ctx,a)}
  // Primitive look values the appearance fit writes (skin, eyes, brows, hair).
  const lookOf=l=>Object.fromEntries(Object.entries(l??{}).filter(([k,v])=>v!==Object(v)&&/skin|eye|iris|brow|hair|shade|sun|freckle/i.test(k)))
  const lookBefore=lookOf(ctx.s.look)
  const t0=performance.now()
  const run=await matchImage(ctx,file,deps)
  const seconds=+((performance.now()-t0)/1000).toFixed(1)
  ctx.notify=notify
  const classified=run?.classified??(found?classify(found):null)
  const plan=run?.plan??(classified?.person?planMatch(classified,{engine:ctx.s.engine}):null)
  const steps=(run?.steps??[]).map(({step,applied,skipped})=>({region:step.region,skipped:skipped??null,
    info:step.region==='appearance'&&applied?Object.fromEntries(Object.entries(applied.info).map(([k,v])=>[k,{changed:v.changed,reason:v.reason}])):undefined,
    white:applied?.white,freckles:applied?.freckles?{count:applied.freckles.count??0,reason:applied.freckles.reason}:undefined,
    hair:step.region==='hair'&&applied?{color:applied.color,measure:applied.measure,style:applied.style&&{name:applied.style.name,length:applied.style.length,fringe:applied.style.fringe,exact:applied.style.exact},why:applied.why}:undefined,
    expression:step.region==='expression'?applied:undefined,head:step.region==='head'?applied:undefined,
    mouth:step.region==='mouth'&&applied?{value:applied.value,start:applied.start,before:applied.before,after:applied.after,target:applied.target}:undefined,
    face:step.region==='face'&&applied?{mouth:run.steps.find(s=>s.step===step)?.results?.[0]?.mouth?.value,smile:run.steps.find(s=>s.step===step)?.results?.[0]?.smile?.scale}:undefined}))
  const face=found?.face
  const slimFace=f=>f&&{matrix:f.matrix,retry:!!f.retry,crop:f.crop,photo:f.photo?.height?{height:f.photo.height}:undefined,blendshapes:f.blendshapes&&Object.fromEntries(Object.entries(f.blendshapes).map(([k,v])=>[k,+v.toFixed(4)])),
    points:f.points.map(p=>({x:+p.x.toFixed(5),y:+p.y.toFixed(5),confidence:+p.confidence.toFixed(4)}))}
  // Run-length hair mask for offline threshold sweeps.
  const rle=m=>{if(!m?.data)return null;const r=[];let v=0,n=0;for(const b of m.data){if((b?1:0)===v)n++;else{r.push(n);v^=1;n=1}}r.push(n);return {width:m.width,height:m.height,rle:r}}
  // Raw inputs of the threshold gates, for offline sweeps: the hair band
  // hair colour (HAIR_COLOR_COVER, HAIR_SKIN_MARGIN), brow cover (BROW_HIDDEN), the freckle score
  // and where the spots are (FRECKLED, SHARP, CHEEK_SPOTS, NOSE_SPOTS) and the sclera gains (GAIN_LIMIT).
  const gates={}
  if(face&&pixels&&found.hair?.data)gates.hairTone=hairColor(pixels,found.hair,face.points)
  if(face&&found.hair?.data)gates.browCover=browCover(found.hair,face.points)
  if(face?.photo?.data){
    const fr=freckleScore(face.photo,face.points)
    gates.freckles=fr&&{score:fr.score!=null?+fr.score.toFixed(3):null,count:fr.count??null,sharp:fr.sharp!=null?+fr.sharp.toFixed(4):null,pupils:fr.pupils!=null?+fr.pupils.toFixed(1):null,reason:fr.reason??null,cheeks:fr.cheeks??null,nose:fr.nose??null}
    const wb=scleraWhite(face.photo,face.points);gates.white=wb&&{gains:wb.gains,rgb:wb.rgb,samples:wb.samples}
  }
  const result={seconds,toasts,steps,notes:plan?.notes??[],classified,camera,faceFit,gates,look:{before:lookBefore,after:lookOf(ctx.s.look)},
    found:found&&{face:slimFace(face),pose:found.pose&&{points:found.pose.points.map(p=>({x:+p.x.toFixed(5),y:+p.y.toFixed(5),confidence:+p.confidence.toFixed(4)}))},
      hair:rle(found.hair),hands:found.hands?.length??0,error:found.error},
    region:M.regionClass(classified,plan?.steps??[]),planned:plan?.steps?.map(s=>s.region)??[]}
  // Photo-side colour targets.
  if(face?.photo?.data){
    const white=scleraWhite(face.photo,face.points)
    result.photo={skinRaw:M.skinLab(face.photo,face.points,found.hair),
      skin:M.skinLab(white?balance(face.photo,white.gains):face.photo,face.points,found.hair),hair:M.hairLab(face.photo,found.hair,face.points)}
  }
  // Pose: the committed character from the body fit's camera, registered to
  // the photo, read by the pose detector (measures.js / pose.js).
  if(body&&run?.steps){
    const ratio=found?.pose?.ratio??(pixels?pixels.width/pixels.height:1)
    try{
      const {png,result:pr}=await renderPose(ctx,body,ratio)
      result.poseRender={...pr,body}
      result.posePng=png
    }catch(e){result.poseRender={error:String(e?.message||e),body}}
  }
  // Render the committed character from the photo's camera (as frontProbe
  // does, plus a pixel readback) and read it with the same detectors.
  if(faceFit&&run?.changed){
    const {renderer,figure,scene}=ctx.stage,w=640,h=768
    const view=cameraForReference()('Front',camera??undefined,w,h,w/.20,w/2,h/2)
    const model=ctx.fitIdentity(false,ctx.s)
    const center=new three.Vector3().fromArray(model.joints,ctx.body.jointNames.indexOf('head')*3)
    center.y+=.052;center.z+=.024
    view.position.add(center).add(figure.group.position);view.updateMatrixWorld()
    const surface=new three.WebGLRenderTarget(w,h,{colorSpace:three.SRGBColorSpace,samples:4}),buf=new Uint8Array(w*h*4)
    const canvas=Object.assign(document.createElement('canvas'),{width:w,height:h}),g=canvas.getContext('2d'),frame=g.createImageData(w,h)
    const prev=renderer.getRenderTarget()
    try{
      figure.update(model,{...ctx.s.look,shade:'studio'})
      renderer.setRenderTarget(surface);renderer.clear();renderer.render(scene,view)
      renderer.readRenderTargetPixels(surface,0,0,w,h,buf)
    }finally{renderer.setRenderTarget(prev);surface.dispose();ctx.draw?.()}
    for(let i=0;i<h;i++)frame.data.set(buf.subarray(4*w*i,4*w*(i+1)),4*w*(h-1-i))
    g.putImageData(frame,0,0)
    let shot=canvas,r=await detect(canvas,true)
    // A second, spurious face (seen once in 22 renders) fails detect();
    // re-read the central 80%: every measure is scale-free.
    if(r.error==='Crop to one person'){
      shot=Object.assign(document.createElement('canvas'),{width:.8*w,height:.8*h})
      shot.getContext('2d').drawImage(canvas,-.1*w,-.1*h)
      r=await detect(shot,true)
      if(!r.error)r.recropped=true
    }
    const mask=await segmentHair(shot).catch(()=>null)
    result.renderPng=canvas.toDataURL('image/png')
    if(!r.error)result.render={...slimFace(r),recropped:!!r.recropped,skin:M.skinLab(r.photo,r.points,mask),hair:M.hairLab(r.photo,mask,r.points)}
    else result.render={error:r.error}
  }
  return result
}

