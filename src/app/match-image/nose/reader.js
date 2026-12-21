// Reads the four nose measures from images with the three landmark networks (package models 'nose-face',
// 'nose-crop', 'nose-chin'; onnxruntime-web on the WASM backend). Two paths, as in the research harness:
//  - a photo: stage 1 on a square crop around the face box, re-centred twice on its own points; stage 2 (nose)
//    and stage 3 (chin) crop the full-resolution photo around the stage-1 points; stage 2 supplies the nose points
//    and inner canthi, stage 3 the chin, stage 1 the outer canthi, each where its prediction lies inside its crop;
//  - a render: the candidate's native nose (or chin) view with its exact projected points (probe.js): only that
//    stage runs, framed from the exact points.
// All points are returned in the source image's pixels.
import {NOSE_STAGE,CHIN_STAGE,N_POINTS,noseMeasures,inSteps} from './points.js'
import {SIZE,FILL,cropMatrix,boxMatrix,noseMatrix,apply,invert} from './frame.js'
import {warpCrop} from './warp.js'

export const MODELS=['nose-face','nose-crop','nose-chin']
export const REFINE=2

let runtime
async function onnx(){
  runtime??=(async()=>{
    const [ort,{default:wasm}]=await Promise.all([import('onnxruntime-web/wasm'),import('onnxruntime-web/ort-wasm-simd-threaded.wasm?url')])
    ort.env.wasm.wasmPaths={wasm}
    // Threads need cross-origin isolation (SharedArrayBuffer); the editor works without it.
    ort.env.wasm.numThreads=globalThis.crossOriginIsolated?Math.min(4,navigator.hardwareConcurrency||1):1
    return ort
  })().catch(e=>{runtime=null;throw e})
  return runtime
}

// One network on one crop. Returns the 607 points in source px and whether each lies inside the crop.
export function decode(xy,M,size=SIZE){
  const Mi=invert(M),points=new Array(N_POINTS),inside=new Array(N_POINTS)
  for(let k=0;k<N_POINTS;k++){
    const q=[xy[2*k],xy[2*k+1]]
    inside[k]=q[0]>=0&&q[1]>=0&&q[0]<size&&q[1]<size
    points[k]=apply(Mi,q)
  }
  return {points,inside}
}

// Stage-1 crop from the face box, then REFINE re-centrings on the predicted points (overlay.py refine).
export async function readStage1(net,image,box){
  let M=cropMatrix(box.cx,box.cy,box.side)
  let out
  for(let i=0;i<=REFINE;i++){
    out=decode(await net('nose-face',image,M),M)
    if(i<REFINE)M=boxMatrix(out.points)
  }
  return {...out,M}
}

// Replace `keys` of `points` by `stage` where its prediction lies inside its crop.
export function merge(points,stage,keys){
  const out=points.slice()
  for(const k of keys)if(stage.inside[k])out[k]=stage.points[k]
  return out
}

export async function readPhoto(net,image,box){
  const s1=await readStage1(net,image,box)
  const Mn=noseMatrix(s1.points,'nose'),Mc=noseMatrix(s1.points,'chin')
  const s2=decode(await net('nose-crop',image,Mn),Mn),s3=decode(await net('nose-chin',image,Mc),Mc)
  const points=merge(merge(s1.points,s2,NOSE_STAGE),s3,CHIN_STAGE)
  return {points,measures:noseMeasures(points),reading:inSteps(noseMeasures(points))}
}

// A render's native view (rgba, its own px) with the exact projected points in the same px: the stage for that
// view, framed from the exact points. kind 'nose' -> nose points + inner canthi; 'chin' -> the chin.
export async function readView(net,view,kind){
  const M=noseMatrix(view.points,kind)
  const s=decode(await net(kind==='nose'?'nose-crop':'nose-chin',view,M),M)
  return merge(view.points,s,kind==='nose'?NOSE_STAGE:CHIN_STAGE)
}

// The network runner over the package models: net(id, image {rgba, w, h}, M) -> Float32Array xy [607 * 2].
// `runtime` replaces the editor's onnxruntime-web build (Node tests pass the package's own entry).
export async function createNet(bytesOf,runtime=null){
  const ort=runtime??await onnx()
  const sessions={}
  const release=()=>Promise.all(Object.values(sessions).map(s=>s.release?.()))
  try{
    for(const id of MODELS)sessions[id]=await ort.InferenceSession.create(await bytesOf(id),{executionProviders:['wasm']})
  }catch(e){
    // A later model that fails to load must not strand the sessions already created.
    await release()
    throw e
  }
  const net=async(id,image,M)=>{
    const input=new ort.Tensor('float32',warpCrop(image.rgba,image.w,image.h,M),[1,3,SIZE,SIZE])
    const out=await sessions[id].run({image:input})
    return out.xy.data
  }
  net.release=release
  return net
}

// The face box for stage 1 from MediaPipe face landmarks (detect.js points: x right, y up, in image heights about
// the centre; ratio = width / height), in source px of an image h px high.
export function faceBox(points,ratio,h){
  const px=points.map(p=>[(p.x+ratio/2)*h,(.5-p.y)*h])
  let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity
  for(const [x,y] of px){x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y)}
  return {cx:(x0+x1)/2,cy:(y0+y1)/2,side:Math.max(x1-x0,y1-y0)/FILL}
}

