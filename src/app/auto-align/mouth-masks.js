// CPU depth pass on the posed surfaces, in the RGB probe's pixel frame.
// Class 0 includes *occluders*: gums, oral cavity, other teeth and skin.
import {Matrix4,Vector3} from 'three'
import {buildDentition} from '../../head/dentition.js'
export const UPPER=1,LOWER=2,LIP=3

// buildDentition orders each arch by signed distance from its center,
// seven crowns per side. Central and lateral incisors are the middle four.
export function classifyCrowns(crowns){
  if(crowns.length!==28)throw Error('Unexpected dental layout')
  return crowns.map((c,i)=>({...c,incisor:!c.lower&&i>=5&&i<=8}))
}

export function renderMasks({body,teeth,crowns,camera,width,height,rect},crosses){
  const {w,h}=rect,mask=new Uint8Array(w*h),depth=new Float64Array(w*h).fill(Infinity)
  const lips=[],enamel=[]
  const vp=new Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse)
  function draw(mesh,skin){
    mesh.updateWorldMatrix(true,false)
    const g=mesh.geometry,index=g.index.array,{position,lipBand}=g.attributes
    const labels=new Uint8Array(index.length/3)
    if(!skin)for(const c of crowns)labels.fill(c.lower?LOWER:c.incisor?UPPER:0,c.first/3,c.last/3)
    const world=crosses?new Float32Array(position.count*3):null,screen=new Float64Array(position.count*3)
    const v=new Vector3()
    for(let i=0;i<position.count;i++){
      v.fromBufferAttribute(position,i).applyMatrix4(mesh.matrixWorld)
      if(world)v.toArray(world,3*i)
      v.applyMatrix4(vp)
      v.x=(1+v.x)*width/2-rect.x
      v.y=(1-v.y)*height/2-rect.y
      v.toArray(screen,3*i)
    }
    const lower=i=>lipBand.getX(i)>=0&&lipBand.getY(i)<0&&lipBand.getZ(i)>0
    for(let j=0;j<index.length;j+=3){
      const a=index[j],b=index[j+1],c=index[j+2],A=3*a,B=3*b,C=3*c
      // Majority vertex membership in the rig's rest-space vermilion band.
      const k=skin?(lower(a)+lower(b)+lower(c)>=2?LIP:0):labels[j/3]
      if(k&&crosses){
        const patch=k===LIP?lips:enamel
        for(const i of [A,B,C])patch.push(world[i],world[i+1],world[i+2])
      }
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
  if(crosses&&(!lips.length||!enamel.length))throw Error('Missing lip or dental surface')
  return {mask,penetration:crosses?.(lips,enamel)}
}

export function measureMasks(mask,w,h,mid){
  const columns=[]
  let upperPixels=0,lowerPixels=0,lipPixels=0
  for(let x=0;x<w;x++){
    let edge=null,lip=null
    for(let y=0;y<h;y++){
      const k=mask[y*w+x]
      if(k===UPPER){upperPixels++;edge=y;lip=null}
      if(k===LOWER)lowerPixels++
      if(k===LIP){lipPixels++;if(edge!=null&&lip==null)lip=y}
    }
    columns.push({x,edge,lip,gap:lip==null?null:lip-edge-1})
  }
  const summarize=cols=>{
    const paired=cols.filter(c=>c.gap!=null).length,touching=cols.filter(c=>c.gap===0).length
    return {paired,touching,contact:paired?touching>0:null}
  }
  return {upperPixels,lowerPixels,lipPixels,lowerExposed:lowerPixels>0,columns,...summarize(columns),
    left:summarize(columns.filter(c=>c.x+.5<mid)),right:summarize(columns.filter(c=>c.x+.5>=mid))}
}

// Use the same detector-aligned rectangle throughout a probe. The crown
// index ranges are invariant across tooth styles. Only cache the ranges.
let crowns
export function mouthRect(points,width,height){
  const a=points[61],b=points[291]
  const w=Math.round(1.6*height*Math.hypot(a.x-b.x,a.y-b.y)),h=Math.round(.65*w)
  return {x:Math.round((width+(a.x+b.x)*height-w)/2),y:Math.round((height-(a.y+b.y)*height-h)/2),w,h}
}

// {paired, touching}: columns with an upper incisor over the lower lip, and
// those of them where the two meet. Null without the surfaces.
export function contactColumns(figure,probe){
  const teeth=figure.group.getObjectByName?.('Teeth'),rect=probe.mouthRect
  if(!rect||!teeth?.geometry.userData.dental||!figure.mesh?.geometry.attributes.lipBand)return null
  crowns??=classifyCrowns(buildDentition().crowns)
  const {width,height}=probe.canvas
  const {mask}=renderMasks({body:figure.mesh,teeth,crowns,camera:probe.view,width,height,rect})
  const {paired,touching}=measureMasks(mask,rect.w,rect.h,rect.w/2)
  return {paired,touching}
}
export function touchingColumns(figure,probe){
  const m=contactColumns(figure,probe)
  return m?.paired?m.touching:null
}
