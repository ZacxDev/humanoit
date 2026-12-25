// CPU depth pass on the posed surfaces, in the RGB probe's pixel frame.
// Class 0 includes *occluders*: gums, oral cavity, other teeth and skin.
import {Matrix4,Vector3} from 'three'
import {buildDentition} from '../../head/dentition.js'
const UPPER=1,LOWER=2,LIP=3

// buildDentition orders each arch by signed distance from its center,
// seven crowns per side. Central and lateral incisors are the middle four.
function classifyCrowns(crowns){
  if(crowns.length!==28)throw Error('Unexpected dental layout')
  return crowns.map((c,i)=>({...c,incisor:!c.lower&&i>=5&&i<=8}))
}

// Rasterises the posed lower-lip band (body) and the teeth into a w x h
// mask over rect, nearest surface wins (depth-tested).
export function renderMasks({body,teeth,crowns,camera,width,height,rect}){
  const {w,h}=rect,mask=new Uint8Array(w*h),depth=new Float64Array(w*h).fill(Infinity)
  const vp=new Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse)
  function draw(mesh,skin){
    mesh.updateWorldMatrix(true,false)
    const g=mesh.geometry,index=g.index.array,{position,lipBand}=g.attributes
    const labels=new Uint8Array(index.length/3)
    if(!skin)for(const c of crowns)labels.fill(c.lower?LOWER:c.incisor?UPPER:0,c.first/3,c.last/3)
    const screen=new Float64Array(position.count*3)
    const v=new Vector3()
    for(let i=0;i<position.count;i++){
      v.fromBufferAttribute(position,i).applyMatrix4(mesh.matrixWorld).applyMatrix4(vp)
      v.x=(1+v.x)*width/2-rect.x
      v.y=(1-v.y)*height/2-rect.y
      v.toArray(screen,3*i)
    }
    const lower=i=>lipBand.getX(i)>=0&&lipBand.getY(i)<0&&lipBand.getZ(i)>0
    for(let j=0;j<index.length;j+=3){
      const a=index[j],b=index[j+1],c=index[j+2],A=3*a,B=3*b,C=3*c
      // Majority vertex membership in the rig's rest-space vermilion band.
      const k=skin?(lower(a)+lower(b)+lower(c)>=2?LIP:0):labels[j/3]
      const x=screen[A],y=screen[A+1],u=screen[B],v=screen[B+1],s=screen[C],t=screen[C+1]
      const x0=Math.max(0,Math.ceil(Math.min(x,u,s)-.5)),x1=Math.min(w-1,Math.floor(Math.max(x,u,s)-.5))
      const y0=Math.max(0,Math.ceil(Math.min(y,v,t)-.5)),y1=Math.min(h-1,Math.floor(Math.max(y,v,t)-.5))
      if(x0>x1||y0>y1)continue
      const det=(u-x)*(t-y)-(s-x)*(v-y)
      if(!det)continue
      for(let py=y0;py<=y1;py++)for(let px=x0;px<=x1;px++){
        const dx=px+.5-x,dy=py+.5-y
        const p=(dx*(t-y)-dy*(s-x))/det,q=((u-x)*dy-(v-y)*dx)/det
        if(p<0||q<0||p+q>1)continue
        const z=(1-p-q)*screen[A+2]+p*screen[B+2]+q*screen[C+2],i=py*w+px
        if(z>=-1&&z<=1&&z<depth[i]){depth[i]=z;mask[i]=k}
      }
    }
  }
  draw(body,true)
  draw(teeth,false)
  return mask
}

// Per column: the lowest visible upper-incisor pixel, then the first lower-lip
// pixel below it. paired: columns with both; touching: those with no gap.
function measureMasks(mask,w,h){
  let paired=0,touching=0
  for(let x=0;x<w;x++){
    let edge=null,lip=null
    for(let y=0;y<h;y++){
      const k=mask[y*w+x]
      if(k===UPPER){edge=y;lip=null}
      if(k===LIP&&edge!=null&&lip==null)lip=y
    }
    if(lip!=null){paired++;if(lip===edge+1)touching++}
  }
  return {paired,touching}
}

// Use the same detector-aligned rectangle throughout a probe. The crown
// index ranges are invariant across tooth styles. Only cache the ranges.
let crowns
export function mouthRect(points,width,height){
  const a=points[61],b=points[291]
  const w=Math.round(1.6*height*Math.hypot(a.x-b.x,a.y-b.y)),h=Math.round(.65*w)
  return {x:Math.round((width+(a.x+b.x)*height-w)/2),y:Math.round((height-(a.y+b.y)*height-h)/2),w,h}
}

// {paired, touching} for the figure as the probe's last render posed it.
// Null without the surfaces.
export function contactColumns(figure,probe){
  const teeth=figure.group.getObjectByName?.('Teeth'),rect=probe.mouthRect
  if(!rect||!teeth?.geometry.userData.dental||!figure.mesh?.geometry.attributes.lipBand)return null
  crowns??=classifyCrowns(buildDentition().crowns)
  const {width,height}=probe.canvas
  return measureMasks(renderMasks({body:figure.mesh,teeth,crowns,camera:probe.view,width,height,rect}),rect.w,rect.h)
}

// A single thin tooth pixel can extend across the seam. Keep exact contact,
// but count substantial visible tooth columns separately for side ranking.
export function measureSides(mask,w,h,mid,leftPositive){
  function half(lo,hi){
    let touching=0,visible=0,incisor=0,clear=0,lip=0,lower=0
    for(let x=lo;x<hi;x++){
      let edge=-1,teeth=0,height=0
      for(let y=0;y<h;y++){
        const k=mask[y*w+x]
        if(k===UPPER){edge=y;teeth++}
        if(k===LOWER)lower++
        if(k===LIP)height++
      }
      lip+=height
      if(edge>=0&&edge+1<h&&mask[(edge+1)*w+x]===LIP){
        touching++
        if(teeth>=3)visible++
        incisor+=Math.min(teeth,10)
      }else if(height)clear++
    }
    return {touching,visible,incisor,height:lip/(hi-lo),clear,lower}
  }
  const negative=half(0,mid),positive=half(mid,w)
  return leftPositive?{L:positive,R:negative}:{L:negative,R:positive}
}

// Use the posed seam and projected anatomical corners, never the detector's
// retry order. A mirrored projection reverses the X direction of rig left.
export function sideContacts(figure,probe,rig){
  const body=figure.mesh,teeth=figure.group.getObjectByName('Teeth')
  if(!teeth?.geometry.userData.dental||!body?.geometry.attributes.lipBand)return null
  body.updateWorldMatrix(true,false)
  const {width,height}=probe.canvas,camera=probe.view
  // Rig indices address the welded posed surface. Makeup can replace
  // mesh.geometry with UV-split vertices in a different order. Keep
  // rasterizing the displayed mesh, which has the matching lip band.
  const point=i=>new Vector3().fromBufferAttribute(figure.geometry.attributes.position,i)
    .applyMatrix4(body.matrixWorld).project(camera)
  const left=point(6135),right=point(rig.mirrorVertex(6135)),center=point(2905)
  const mid=Math.round(Math.abs(left.x-right.x)*width*.32)
  if(!(mid>0))return null
  const rect={x:Math.round((1+center.x)*width/2)-mid,y:Math.round((1-center.y)*height/2)-Math.round(mid*.45),
    w:mid*2,h:mid}
  crowns??=classifyCrowns(buildDentition().crowns)
  return measureSides(renderMasks({body,teeth,crowns,camera,width,height,rect}),rect.w,rect.h,mid,left.x>right.x)
}
