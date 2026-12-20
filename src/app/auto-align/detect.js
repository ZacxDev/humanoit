import {modelBytes} from '../package-install.js'
import {FaceLandmarker,PoseLandmarker,ImageSegmenter,HandLandmarker} from '@mediapipe/tasks-vision'
import wasmLoaderPath from '@mediapipe/tasks-vision/vision_wasm_internal.js?url'
import wasmBinaryPath from '@mediapipe/tasks-vision/vision_wasm_internal.wasm?url'

const models=new Map()
function detector(face){
  if(!models.has(face)){
    const name=face?'face':'pose'
    const type=face?FaceLandmarker:PoseLandmarker
    // Matrix (head yaw) and blendshapes (expression, mouth pose) are for the
    // photo match. Both are downstream outputs: the landmarks are unchanged.
    const options=face?{numFaces:2,minFaceDetectionConfidence:.35,minFacePresenceConfidence:.4,
      outputFacialTransformationMatrixes:true,outputFaceBlendshapes:true}:
      {numPoses:2,minPoseDetectionConfidence:.42,minPosePresenceConfidence:.45,outputSegmentationMasks:true}
    models.set(face,modelBytes(name).then(modelAssetBuffer=>type.createFromOptions({wasmLoaderPath,wasmBinaryPath},{
      baseOptions:{modelAssetBuffer,delegate:'CPU'},runningMode:'IMAGE',...options
    })).catch(e=>{models.delete(face);throw e}))
  }
  return models.get(face)
}

// Detect on the same handedness the artist sees. Coordinates stay in image
// heights about the centre, y upwards, independent of preview pan and zoom.
export async function detect(image,face,flip=false,retry=false){
  await image.decode?.()
  const widthPx=image.naturalWidth||image.width,heightPx=image.naturalHeight||image.height
  const canvas=document.createElement('canvas')
  const scale=Math.min(1,1280/Math.max(widthPx,heightPx))
  // CPU mask readback requires rows aligned to four pixels.
  const w=canvas.width=4*Math.ceil(scale*widthPx/4)
  const h=canvas.height=Math.max(1,Math.round(scale*heightPx))
  const g=canvas.getContext('2d')
  if(flip!==retry)g.setTransform(-1,0,0,1,w,0)
  g.drawImage(image,0,0,w,h)
  const model=await detector(face)
  const result=model.detect(canvas)
  try{
    const people=face?result.faceLandmarks:result.landmarks
    if(face&&!people.length&&!retry)return detect(image,true,flip,true)
    if(people.length!==1)return {error:people.length?'Crop to one person':face?'No clear face':'No clear pose'}
    const ratio=widthPx/heightPx
    const points=people[0].map(({x,y,visibility,presence})=>({
      x:(x-.5)*ratio*(retry?-1:1),y:.5-y,confidence:x<=.005||x>=.995||y<=.005||y>=.995?0:
        face?1:Math.min(visibility??1,presence??1)
    }))
    const mask=result.segmentationMasks?.[0]
    const matrix=face&&result.facialTransformationMatrixes?.[0]?.data
    const shapes=face&&result.faceBlendshapes?.[0]?.categories
    if(!mask)return {points,ratio,retry,...(matrix?{matrix:Array.from(matrix)}:{}),
      ...(shapes?{blendshapes:Object.fromEntries(shapes.map(c=>[c.categoryName,c.score]))}:{}),photo:face?{
      width:w,height:h,ratio,reverse:retry,data:g.getImageData(0,0,w,h).data
    }:undefined}
    const data=mask.getAsFloat32Array().slice()
    const width=mask.width,height=mask.height
    return {points,ratio,inside(x,y){
      const u=Math.floor((.5+x/ratio)*width),v=Math.floor((.5-y)*height)
      if(u<0||v<0||u>=width||v>=height)return null
      return data[v*width+u]>.5
    }}
  }finally{result.close?.()}
}

// A small native-resolution crop lets the profile pass find the physical
// edge near the coarse segmentation mask. Keep the displayed handedness.
export function hipCrop(image,flip,{points,ratio}){
  const hips=[points[23],points[24]].filter(p=>p.confidence>=.55)
  if(!hips.length)return
  const mean=axis=>hips.reduce((sum,p)=>sum+p[axis],0)/hips.length
  const x=mean('x'),y=mean('y'),side=.32
  const h=image.naturalHeight,w=Math.min(1024,Math.round(h*side))
  const canvas=document.createElement('canvas')
  canvas.width=canvas.height=w
  const g=canvas.getContext('2d')
  if(flip)g.setTransform(-1,0,0,1,w,0)
  g.drawImage(image,(ratio/2+(flip?-x:x)-side/2)*h,(.5-y-side/2)*h,side*h,side*h,0,0,w,w)
  return {crop:{x,y,side},photo:{width:w,height:w,data:g.getImageData(0,0,w,w).data}}
}

// A face in a full-length reference can be too small for the face detector.
// Crop around pose landmarks and transform detections back into photo space.
export async function detectHead(image,flip,body){
  body??=await detect(image,false,flip)
  if(body.error)return body.error==='No clear pose'?detect(image,true,flip):body
  const [nose]=body.points,a=body.points[11],b=body.points[12]
  if(nose.confidence<.5)return {error:'Face is obscured'}
  const side=Math.min(1,Math.max(.14,Math.abs(nose.y-(a.y+b.y)/2)*2.6))
  const canvas=document.createElement('canvas')
  canvas.width=canvas.height=512
  const g=canvas.getContext('2d')
  if(flip)g.setTransform(-1,0,0,1,512,0)
  const h=image.naturalHeight,x=body.ratio/2+(flip?-1:1)*nose.x,y=.5-nose.y
  g.drawImage(image,(x-side/2)*h,(y-side/2)*h,side*h,side*h,0,0,512,512)
  const data=await detect(canvas,true)
  if(data.error)return data
  data.crop={x:nose.x,y:nose.y,side}
  for(const p of data.points){
    p.x=nose.x+p.x*side;p.y=nose.y+p.y*side
    if(Math.abs(p.x)>=body.ratio/2||Math.abs(p.y)>=.5)p.confidence=0
  }
  return data
}

// Hair segmentation for the viewport photo match (package 'hair'). Returns a
// mask in the photo's own pixels (at most 1280 px on the long side), top-down.
let hairModel
export async function segmentHair(image){
  hairModel??=modelBytes('hair').then(modelAssetBuffer=>ImageSegmenter.createFromOptions({wasmLoaderPath,wasmBinaryPath},{
    baseOptions:{modelAssetBuffer,delegate:'CPU'},runningMode:'IMAGE',outputConfidenceMasks:true,outputCategoryMask:false
  })).catch(e=>{hairModel=null;throw e})
  const model=await hairModel
  await image.decode?.()
  const w0=image.naturalWidth||image.width,h0=image.naturalHeight||image.height
  const scale=Math.min(1,1280/Math.max(w0,h0))
  const canvas=document.createElement('canvas')
  canvas.width=Math.max(1,Math.round(w0*scale));canvas.height=Math.max(1,Math.round(h0*scale))
  canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height)
  const result=model.segment(canvas)
  try{
    const mask=result.confidenceMasks?.at(-1)
    if(!mask)return null
    const values=mask.getAsFloat32Array(),data=new Uint8Array(values.length)
    for(let i=0;i<values.length;i++)data[i]=values[i]>.5?1:0
    return {width:mask.width,height:mask.height,data}
  }finally{result.close?.()}
}

// Person segmentation for the viewport photo match (package 'segment', the
// selfie multiclass model): a category per pixel (0 background, 1 hair,
// 2 body skin, 3 face skin, 4 clothes, 5 other) in the photo's own pixels (at
// most 1280 px on the long side), top-down. Reads heads the face and pose
// models miss: side-on and turned away (match-image/views.js).
let segmentModel
export async function segmentPerson(image){
  segmentModel??=modelBytes('segment').then(modelAssetBuffer=>ImageSegmenter.createFromOptions({wasmLoaderPath,wasmBinaryPath},{
    baseOptions:{modelAssetBuffer,delegate:'CPU'},runningMode:'IMAGE',outputConfidenceMasks:false,outputCategoryMask:true
  })).catch(e=>{segmentModel=null;throw e})
  const model=await segmentModel
  await image.decode?.()
  const w0=image.naturalWidth||image.width,h0=image.naturalHeight||image.height
  const scale=Math.min(1,1280/Math.max(w0,h0))
  const canvas=document.createElement('canvas')
  canvas.width=Math.max(1,Math.round(w0*scale));canvas.height=Math.max(1,Math.round(h0*scale))
  canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height)
  const result=model.segment(canvas)
  try{
    const mask=result.categoryMask
    if(!mask)return null
    return {width:mask.width,height:mask.height,data:mask.getAsUint8Array().slice()}
  }finally{result.close?.()}
}

// Hand landmarks for the viewport photo match (package 'hand'): up to two
// hands with the subject's side ('l'/'r', from MediaPipe handedness, which
// names the subject's hands), a score and 21 points in detect()'s frame.
let handModel
export async function detectHands(image){
  handModel??=modelBytes('hand').then(modelAssetBuffer=>HandLandmarker.createFromOptions({wasmLoaderPath,wasmBinaryPath},{
    baseOptions:{modelAssetBuffer,delegate:'CPU'},runningMode:'IMAGE',numHands:2,minHandDetectionConfidence:.5,minHandPresenceConfidence:.5
  })).catch(e=>{handModel=null;throw e})
  const model=await handModel
  await image.decode?.()
  const w0=image.naturalWidth||image.width,h0=image.naturalHeight||image.height
  const scale=Math.min(1,1280/Math.max(w0,h0)),ratio=w0/h0
  const canvas=document.createElement('canvas')
  canvas.width=Math.max(1,Math.round(w0*scale));canvas.height=Math.max(1,Math.round(h0*scale))
  canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height)
  const result=model.detect(canvas)
  return result.landmarks.map((points,i)=>{
    const label=result.handednesses?.[i]?.[0]
    return {side:label?.categoryName==='Left'?'l':'r',score:label?.score??0,
      points:points.map(({x,y,z})=>({x:(x-.5)*ratio,y:.5-y,z}))}
  })
}

// Face parser for the photo match's mouth state (package 'mouthParser',
// match-image/mouth-parser.js). Returns parse(rgba, size) -> classes.
let mouthParser
export async function loadMouthParser(){
  mouthParser??=Promise.all([modelBytes('mouthParser'),import('../match-image/mouth-parser.js')]).then(([bytes,m])=>{
    const model=m.readMouthParser(bytes)
    return (rgba,size)=>{
      if(size!==model.size)throw Error('Mouth parser input must be '+model.size+' px.')
      return m.argmax(m.parseFace(model,rgba))
    }
  }).catch(e=>{mouthParser=null;throw e})
  return mouthParser
}
