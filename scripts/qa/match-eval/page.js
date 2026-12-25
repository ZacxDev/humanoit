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
import {hairColor,browCover} from '../../../src/app/match-image/hair.js'
import {freckleScore} from '../../../src/app/match-image/freckles.js'
import {headBlob} from '../../../src/app/match-image/views.js'
import {pigmentGroom} from '../../../src/app/match-image/hair-pigment.js'
import {ImageSegmenter} from '@mediapipe/tasks-vision'
import wasmLoaderPath from '@mediapipe/tasks-vision/vision_wasm_internal.js?url'
import wasmBinaryPath from '@mediapipe/tasks-vision/vision_wasm_internal.wasm?url'
import * as M from './measures.js'
import {photoFrame,stableRead} from './pose.js'

// The harness's own person segmenter (selfie multiclass), served by run.mjs
// at SEGMENTER from the packages directory, so the view measures read the
// photo and the render the same way whatever the code under test ships.
export const SEGMENTER='/__match-eval/segment.tflite'
let segmenter
async function segmentCategories(canvas){
  segmenter??=fetch(SEGMENTER).then(r=>{if(!r.ok)throw Error('segmenter unavailable');return r.arrayBuffer()}).then(b=>
    ImageSegmenter.createFromOptions({wasmLoaderPath,wasmBinaryPath},{baseOptions:{modelAssetBuffer:new Uint8Array(b),delegate:'CPU'},
      runningMode:'IMAGE',outputConfidenceMasks:false,outputCategoryMask:true}))
  const r=(await segmenter).segment(canvas)
  try{const m=r.categoryMask;return {width:m.width,height:m.height,data:m.getAsUint8Array().slice()}}finally{r.close?.()}
}
const canvasPixels=c=>({width:c.width,height:c.height,data:c.getContext('2d').getImageData(0,0,c.width,c.height).data})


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

// poseOnly: skip the face-scope fits (face shape, appearance, mouth, nose,
// hairstyle and hair draft) to measure the body and head steps quickly. The body step runs
// first and no later step may write a limb angle (plan.js paths), but the
// render still differs (face shape, look, hair), so the detector's read of it
// moves. Measured on 4 rows in both modes: identical on the 2 with no face
// steps (p_hips1, p_walk21); on the 2 close-ups the arm mean moved +2.3° and
// +3.8° (obama, p_crossed3). Compare pose-only runs with pose-only runs.
export async function evaluate({bytes,type,crop,view,poseOnly=false,trace=false,ablate=false,parity,tint}){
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
  // The photo as the match reads it (at most 1280 px on the long side).
  let photoCanvas=null
  if(view==='back'||view==='profile'){
    const bmp=await createImageBitmap(blob),s=Math.min(1,1280/Math.max(bmp.width,bmp.height))
    photoCanvas=Object.assign(document.createElement('canvas'),{width:Math.max(1,Math.round(bmp.width*s)),height:Math.max(1,Math.round(bmp.height*s))})
    photoCanvas.getContext('2d',{willReadFrequently:true}).drawImage(bmp,0,0,photoCanvas.width,photoCanvas.height)
  }
  const diagnostics=trace?await import('./diagnostics.js'):null
  const log=diagnostics?.traceLog()
  let found,camera=null,faceFit=false,body=null
  const record=parity?{arm:parity,probed:false}:null
  const paths=record?await import('./probe-path.js'):null
  let pixels=null
  const deps={...defaults,traceStage:log?.stage,
    ...(record?paths.pathDeps(defaults,record,()=>camera):{}),
    detect:async image=>(found=await defaults.detect(image)),
    pixels:image=>(pixels=defaults.pixels(image)),
    // The hair draft and nose fit (fork/main since #31/#34) are face-scope steps too.
    ...(poseOnly?{hairStyles:async()=>[],draftHair:null,nose:null,mouth:null}:{}),
    compute:async(c,pairs,face,scope,o)=>{
      if(poseOnly&&face)return {outcome:{error:'pose-only run'}}
      const r=await defaults.compute(c,pairs,face,scope,log&&face?{...o,traceSmile:log}:o)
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
  // Primitive look values the appearance fit writes (skin, lips, eyes, brows, hair).
  const lookOf=l=>Object.fromEntries(Object.entries(l??{}).filter(([k,v])=>v!==Object(v)&&/skin|lip|eye|iris|brow|hair|shade|sun|freckle/i.test(k)))
  const lookBefore=lookOf(ctx.s.look),hairBefore=ctx.s.look.hairColor
  const t0=performance.now()
  const run=await matchImage(ctx,file,deps)
  const seconds=+((performance.now()-t0)/1000).toFixed(1)
  ctx.notify=notify
  const classified=run?.classified??(found?classify(found):null)
  const plan=run?.plan??(classified?.person?planMatch(classified,{engine:ctx.s.engine}):null)
  const steps=(run?.steps??[]).map(({step,applied,skipped,report})=>({region:step.region,skipped:skipped??null,
    info:step.region==='appearance'&&applied?Object.fromEntries(Object.entries(applied.info).map(([k,v])=>[k,{changed:v.changed,reason:v.reason,...(v.scale?{scale:v.scale}:{})}])):undefined,
    freckles:applied?.freckles?{count:applied.freckles.count??0,reason:applied.freckles.reason}:undefined,
    hair:step.region==='hair'&&applied?{color:applied.color,measure:applied.measure,style:applied.style&&{name:applied.style.name,length:applied.style.length,fringe:applied.style.fringe,exact:applied.style.exact,family:applied.style.family},why:applied.why,path:applied.path??null,draftError:applied.draftError??null}:undefined,
    expression:step.region==='expression'?applied:undefined,head:step.region==='head'?applied:undefined,
    mouth:step.region==='mouth'&&applied?{value:applied.value,start:applied.start,before:applied.before,after:applied.after,target:applied.target}:undefined,
    // The nose fit's report (applied, or the silent skip's): sliders, readings in P2 steps, stop and stage times.
    nose:step.region==='nose'?(({dx,start,x,target,final,evaluations,stop,iterations,ms})=>({dx,start,x,target,final,evaluations,stop,iterations,ms}))(applied??report??{}):undefined,
    face:step.region==='face'&&applied?{mouth:run.steps.find(s=>s.step===step)?.results?.[0]?.mouth?.value,smile:run.steps.find(s=>s.step===step)?.results?.[0]?.smile?.scale}:undefined}))
  const face=found?.face
  const slimFace=f=>f&&{matrix:f.matrix,retry:!!f.retry,crop:f.crop,photo:f.photo?.height?{height:f.photo.height}:undefined,blendshapes:f.blendshapes&&Object.fromEntries(Object.entries(f.blendshapes).map(([k,v])=>[k,+v.toFixed(4)])),
    points:f.points.map(p=>({x:+p.x.toFixed(5),y:+p.y.toFixed(5),confidence:+p.confidence.toFixed(4)}))}
  // Run-length hair mask for offline threshold sweeps.
  const rle=m=>{if(!m?.data)return null;const r=[];let v=0,n=0;for(const b of m.data){if((b?1:0)===v)n++;else{r.push(n);v^=1;n=1}}r.push(n);return {width:m.width,height:m.height,rle:r}}
  // Raw inputs of the threshold gates, for offline sweeps: the hair band
  // hair colour (HAIR_COLOR_COVER, HAIR_SKIN_MARGIN), brow cover (BROW_HIDDEN), the freckle score
  // and where the spots are (FRECKLED, SHARP, CHEEK_SPOTS, NOSE_SPOTS).
  const gates={}
  if(face&&pixels&&found.hair?.data)gates.hairTone=hairColor(pixels,found.hair,face.points)
  if(face&&found.hair?.data)gates.browCover=browCover(found.hair,face.points)
  if(face?.photo?.data){
    const fr=freckleScore(face.photo,face.points)
    gates.freckles=fr&&{score:fr.score!=null?+fr.score.toFixed(3):null,count:fr.count??null,sharp:fr.sharp!=null?+fr.sharp.toFixed(4):null,pupils:fr.pupils!=null?+fr.pupils.toFixed(1):null,reason:fr.reason??null,cheeks:fr.cheeks??null,nose:fr.nose??null}
  }
  const slimHead=h=>h&&{...h,blob:h.blob&&(({members,...b})=>b)(h.blob)}
  const result={seconds,toasts,steps,notes:plan?.notes??[],classified:classified&&{...classified,head:slimHead(classified.head)},camera,faceFit,gates,look:{before:lookBefore,after:lookOf(ctx.s.look)},
    found:found&&{face:slimFace(face),pose:found.pose&&{points:found.pose.points.map(p=>({x:+p.x.toFixed(5),y:+p.y.toFixed(5),confidence:+p.confidence.toFixed(4)}))},
      hair:rle(found.hair),hands:found.hands?.length??0,error:found.error,segment:!!found.segment,segmentError:found.segmentError??null},
    region:M.regionClass(classified,plan?.steps??[]),planned:plan?.steps?.map(s=>s.region)??[]}
  if(record){
    result.parity=record
    record.controls=await paths.controls(ctx.s)
  }
  // Photo-side colour targets. The match no longer white-balances the photo,
  // so the balanced target (skin) is the raw one; both are kept so older runs
  // still compare.
  if(face?.photo?.data){
    const skin=M.skinLab(face.photo,face.points,found.hair)
    result.photo={skinRaw:skin,skin,hair:M.hairLab(face.photo,found.hair,face.points)}
  }
  // Pose: the committed character from the body fit's camera, registered to
  // the photo, read by the pose detector (measures.js / pose.js).
  if(log)log.committed(ctx.s.head,found?.face)
  if(body&&run?.steps){
    const poseStart=performance.now()
    const ratio=found?.pose?.ratio??(pixels?pixels.width/pixels.height:1)
    try{
      const {png,result:pr}=await renderPose(ctx,body,ratio)
      result.poseRender={...pr,body}
      result.posePng=png
    }catch(e){result.poseRender={error:String(e?.message||e),body}}
    if(log)log.pose(result.poseRender,performance.now()-poseStart)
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
    const draw=look=>{
      figure.update(model,{...look,shade:'studio'})
      renderer.setRenderTarget(surface)
      if(tint)renderer.shadowMap.needsUpdate=true
      renderer.clear();renderer.render(scene,view)
      renderer.readRenderTargetPixels(surface,0,0,w,h,buf)
      renderer.setRenderTarget(prev)
      for(let i=0;i<h;i++)frame.data.set(buf.subarray(4*w*i,4*w*(i+1)),4*w*(h-1-i))
      g.putImageData(frame,0,0)
      return canvas
    }
    try{
      if(tint&&ctx.body.engine==='epic'){
        const {terminalTint,meshDigest}=await import('./lid-tint.js')
        const {controls}=await import('./probe-path.js')
        figure.update(model,{...ctx.s.look,shade:'studio'})
        const study=await terminalTint({mode:tint,state:ctx.s,face,camera,draw,controls,detect,
          mesh:()=>meshDigest(model,figure)})
        result.tint=study.record
        result.tintPng=study.baseline
        result.look.after.skinLidRed=study.record.selected
      }else draw(ctx.s.look)
      log?.rig(ctx,model,view)
    }finally{
      renderer.setRenderTarget(prev)
      surface.dispose()
      if(tint){
        figure.update(model,ctx.s.look)
        renderer.shadowMap.needsUpdate=true
      }
      ctx.draw?.()
    }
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
    log?.final(r)
    if(ctx.body.engine==='epic'){
      try{
        const {detectorSpans}=await import('./parity.js')
        const {meshSpans}=paths??await import('./probe-path.js')
        result.geometry={...meshSpans(ctx,model,view),detectorPx:detectorSpans(r)}
      }catch(e){result.geometry={error:e.message}}
    }
    if(!r.error)result.render={...slimFace(r),recropped:!!r.recropped,skin:M.skinLab(r.photo,r.points,mask),hair:M.hairLab(r.photo,mask,r.points)}
    else result.render={error:r.error}
  }
  // Side-on and turned-away rows: render the committed character from the
  // view camera (head and shoulders), and again with the hair colour put back
  // to the pre-match one; read the hair of photo and renders with the
  // harness's segmenter (measures.js viewHairLab).
  if(photoCanvas){
    try{
      const seg=await segmentCategories(photoCanvas)
      const photoHair=M.viewHairLab(canvasPixels(photoCanvas),seg,headBlob)
      const hv=classified?.hairView,side=hv?.side??classified?.face?.side??null
      const angle=view==='back'?'Back':side==='Right'?'Right':'Left'
      const groom=ctx.s.look.groom
      const base={...ctx.s.look,hairColor:hairBefore,...(groom?{groom:pigmentGroom(groom,hairBefore)}:{})}
      const fitted=viewRender(ctx,angle,ctx.s.look),before=viewRender(ctx,angle,base)
      const read=async c=>M.viewHairLab(canvasPixels(c),await segmentCategories(c),headBlob)
      result.viewHair={angle,photo:photoHair,render:await read(fitted),base:await read(before)}
      result.viewPng=fitted.toDataURL('image/png')
    }catch(e){result.viewHair={error:String(e?.message||e)}}
  }
  if(log){
    result.smileTrace=log.data
    if(ablate&&faceFit&&found?.face?.photo&&ctx.s.head){
      try{
        result.diagnosticPngs={}
        await diagnostics.ablateFit(ctx,found,camera,steps,log.data,result.diagnosticPngs)
      }catch(e){log.data.ablationError=String(e?.message??e)}
    }
  }
  return result
}

// The committed model, head and shoulders, from a reference camera at
// `angle` (Back, Left or Right azimuth), with `look`.
function viewRender(ctx,angle,look){
  const {renderer,figure,scene}=ctx.stage,w=512,h=640
  const view=cameraForReference()(angle,undefined,w,h,w/.6,w/2,h/2)
  const model=ctx.fitIdentity(false,ctx.s)
  const center=new three.Vector3().fromArray(model.joints,ctx.body.jointNames.indexOf('head')*3)
  center.y-=.1
  view.position.add(center).add(figure.group.position);view.updateMatrixWorld()
  const surface=new three.WebGLRenderTarget(w,h,{colorSpace:three.SRGBColorSpace,samples:4}),buf=new Uint8Array(w*h*4)
  const canvas=Object.assign(document.createElement('canvas'),{width:w,height:h}),g=canvas.getContext('2d',{willReadFrequently:true}),frame=g.createImageData(w,h)
  const prev=renderer.getRenderTarget()
  try{
    figure.update(model,{...look,shade:'studio'})
    renderer.setRenderTarget(surface);renderer.clear();renderer.render(scene,view)
    renderer.readRenderTargetPixels(surface,0,0,w,h,buf)
  }finally{renderer.setRenderTarget(prev);surface.dispose();figure.update(model,{...ctx.s.look,shade:'studio'});ctx.draw?.()}
  for(let i=0;i<h;i++)frame.data.set(buf.subarray(4*w*i,4*w*(i+1)),4*w*(h-1-i))
  g.putImageData(frame,0,0)
  return canvas
}

