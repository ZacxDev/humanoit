import {Vector3} from 'three'
import {evidence,contour} from './contour.js'
import {landmarks} from './parity.js'
import {detect} from '../../../src/app/auto-align/detect.js'
import {faceMarks,createView} from '../../../src/app/auto-align/features.js'
import {headlessPair} from '../../../src/app/match-image/pair.js'
import {matchImage,defaults} from '../../../src/app/match-image/index.js'
import {fitFace} from '../../../src/app/auto-align/fit-face.js'
import {pickerProbe} from '../../../src/app/auto-align/fit-iris.js'
import {controls} from './probe-path.js'
import {classify} from '../../../src/app/match-image/classify.js'
const noop=async()=>{}
const channels=h=>({expression:h.expression,raw:h.rawExpression})
function weights(ctx,view,data){
  const visible={...data,points:data.points.map(p=>({...p,confidence:1}))}
  return evidence(view,data,faceMarks(ctx.body,view.angle,visible,1))
}

export async function evaluateContour({bytes,crop,mode}){
  const ctx=window.humanoit
  let blob=new Blob([new Uint8Array(bytes)],{type:'image/jpeg'})
  if(crop){
    const bmp=await createImageBitmap(blob),[x,y,w,h]=crop
    const c=Object.assign(document.createElement('canvas'),{width:Math.round(w*bmp.width),height:Math.round(h*bmp.height)})
    c.getContext('2d').drawImage(bmp,-x*bmp.width,-y*bmp.height)
    bmp.close()
    blob=await new Promise(r=>c.toBlob(r,'image/png'))
  }
  const file=new File([blob],'photo.png',{type:blob.type})
  if(mode==='source'){
    const photo=await defaults.decode(file)
    try{
      const data=await detect(photo.image,true)
      if(!data.points)return {skip:data.error}
      const face=classify({face:data}).face
      if(face?.band!=='front')return {skip:face?.band??'no face'}
      const view=createView(ctx,headlessPair(photo.image,'Front',true),data,true,'face',{mouthAware:true})
      return view?{weights:weights(ctx,view,data),photo:contour(data.points)}:{skip:'no view'}
    }finally{photo.release()}
  }
  const snapshots={}
  window.__contour=(key,value)=>{snapshots[key]=value}
  const notify=ctx.notify
  let notice
  ctx.notify=(...a)=>{notice=String(a[0]);return notify.apply(ctx,a)}
  let run
  try{run=await matchImage(ctx,file,defaults)}finally{ctx.notify=notify;delete window.__contour}
  const result={notice,controls:await controls(ctx.s),applied:run?.steps?.filter(x=>x.applied).map(x=>x.step.region)??[]}
  if(mode==='control')return result
  const {view,data,first}=snapshots
  if(!view||!data){
    if(result.applied.includes('face'))throw Error('Missed face observation')
    return {...result,skip:'no face view'}
  }
  result.input=channels(snapshots.input)
  result.weights=weights(ctx,view,data)
  if(view.angle!=='Front'||!first||!result.applied.includes('face'))return {...result,skip:'no committed front fit'}
  return finish(ctx,result,snapshots)
}

function withSmile(head,donor){
  const expression={...head.expression},rawExpression={...head.rawExpression}
  for(const [out,source,keys] of [[expression,donor.expression,['smile']],
    [rawExpression,donor.rawExpression,['mouthCornerUpL','mouthCornerUpR']]]){
    for(const k of keys){
      if(source?.[k]===undefined)delete out[k]
      else out[k]=source[k]
    }
  }
  return {...head,expression,rawExpression}
}
async function finish(ctx,result,{view,data,first,smiled,cheeks,placement}){
  const state=ctx.snapshot(),head=state.head
  const hide={...state,look:{...state.look,showHair:false}}
  const ids={...landmarks(v=>ctx.body.head.mirrorVertex(v)),10:2949,148:ctx.body.head.mirrorVertex(5542),377:5542}
  const probe=pickerProbe(ctx,hide,placement.camera)
  const theta=-placement.rotation*Math.PI/180,c=Math.cos(theta),s=Math.sin(theta)
  // A second diagnostic with actual skin boundaries. Keep the first solve's
  // registration even on the oracle. Signed errors correspond to outline indices.
  const transform=p=>({x:placement.x+placement.height*(c*p.x-s*p.y),
    y:placement.y+placement.height*(s*p.x+c*p.y)})
  result.placement=placement
  const {figure}=ctx.stage
  function mesh(h){
    return probe.posed({...hide,head:h},m=>{
      figure.group.updateMatrixWorld(true)
      const pts={}
      for(const [index,id] of Object.entries(ids)){
        const v=new Vector3().fromArray(m.positions,3*id).applyMatrix4(figure.mesh.matrixWorld).project(probe.view)
        pts[index]={x:v.x*320,y:v.y*384}
      }
      const {point}=view.landmarks(m,placement.camera)
      const edgeMM=view.outline?.measure(m,point,transform)??[]
      return {mesh:contour(pts),edgeMM}
    })
  }
  const measurements={}
  async function read(name,h,p=probe){
    const detected=await p.readState({...state,head:h})
    measurements[name]={...mesh(h),detector:contour(detected.points),dense:contour(detected.points,true),
      error:detected.error??null,...channels(h)}
  }
  try{
    result.camera=probe.view.projectionMatrix.clone().multiply(probe.view.matrixWorldInverse).toArray()
    result.photo=contour(data.points)
    result.photoDense=contour(data.points,true)
    result.stages=measurements
    const finalSmile=withSmile(first,head)
    await read('firstNeutral',{...first,expression:{},rawExpression:{}})
    await read('first',first)
    result.identical=mesh(first).mesh
    await read('pullLift',finalSmile)
    await read('smiled',smiled)
    if(cheeks)await read('cheeks',cheeks)
    await read('neutral',{...head,expression:{},rawExpression:{}})
    await read('hidden',head)
    const visible=pickerProbe(ctx,state,placement.camera)
    try{
      visible.view.copy(probe.view)
      await read('visible',head,visible)
    }finally{visible.dispose()}
    // Both reruns see precisely the detection and sample weights used at
    // the first fit. The solver may register, but measurement never follows it.
    for(const [name,h] of [['control',withSmile(head,first)],['oracle',head]]){
      const second=await fitFace(ctx,{...state,head:structuredClone(h)},[view],'face',noop)
      await read(name,withSmile(second.state.head,head))
      measurements[name].fit=second.info
    }
    result.unchanged=JSON.stringify(result.controls)===JSON.stringify(await controls(ctx.s))
    return result
  }finally{probe.dispose()}
}
