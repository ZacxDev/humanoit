import {blendshapesOf} from '../../../src/app/match-image/expression.js'
import {FACE_SKIN} from '../../../src/app/match-image/views.js'
import {SKIN_SITES,lab,labDelta} from './measures.js'

const round=x=>Number.isFinite(x)?+x.toFixed(6):null
const dist=(a,b)=>a&&b?Math.hypot(a.x-b.x,a.y-b.y):NaN
const mid=(a,b)=>a&&b?{x:(a.x+b.x)/2,y:(a.y+b.y)/2}:null

// detect() undoes the flip of coordinates but leaves the indices swapped.
function frame(p,retry){
  const a=p?.[retry?263:33],b=p?.[retry?33:263],span=dist(a,b)
  if(!(span>0))return null
  return {x:b.x-a.x,y:b.y-a.y,span,center:mid(a,b)}
}
export function features(face){
  const p=face?.points,f=frame(p,face?.retry)
  if(!f)return null
  const b=blendshapesOf(face),width=dist(p[61],p[291]),seam=mid(p[13],p[14])
  const elevation=(v,o)=>v&&o?(f.x*(v.y-o.y)-f.y*(v.x-o.x))/f.span:NaN
  function side(left){
    const [corner,cheek,t,l,a,z]=left!==!!face.retry?[291,280,386,374,263,362]:[61,50,159,145,33,133]
    return {smile:b?.[left?'mouthSmileLeft':'mouthSmileRight']??null,
      corner:round(elevation(p[corner],seam)/width),cheek:round(elevation(p[cheek],f.center)/f.span),
      aperture:round(dist(p[t],p[l])/dist(p[a],p[z]))}
  }
  return {left:side(true),right:side(false)}
}

export function variants(state,mapped,b){
  const {head}=state,raw={...head.rawExpression}
  const noLift=Object.fromEntries(Object.entries(raw).filter(([k])=>!/^(CTRL_expressions\.)?mouthCornerUp[LR]$/.test(k)))
  for(const k of Object.keys(raw))if(/^(CTRL_expressions\.)?mouthCorner(Pull|Up)[LR]$/.test(k))delete raw[k]
  const pose=(smile,rawExpression=raw)=>({...state,head:{...head,expression:{...head.expression,smile},rawExpression}})
  return {current:state,noLift:pose(head.expression?.smile??0,noLift),off:pose(0),unscaled:pose(mapped?.smile??0),
    asymmetric:pose(head.expression?.smile??0,{...raw,mouthCornerPullL:b?.mouthSmileLeft??0,mouthCornerPullR:b?.mouthSmileRight??0})}
}

export function poseStatus(result,elapsedMs){
  return {status:result.error?'failed':result.unstable?'pending':'settled',draws:result.draws??0,elapsedMs:Math.round(elapsedMs)}
}

const mirror={50:280,280:50}
function sample(s,i,u,v,photo){
  const f=frame(s.points,s.retry),p=s.points?.[s.retry?(mirror[i]??i):i]
  if(!p||!f||!s.skin?.data||!s.hair?.data)return
  // Same fractional eye-frame offset in each image. Masks are unflipped.
  const {width:w,height:h,data,reverse}=s.pixels
  const x=.5+(p.x+u*f.x-v*f.y)*h/w,y=.5-p.y-u*f.y-v*f.x
  if(!(x>=0&&x<1&&y>=0&&y<1))return
  const at=m=>m.data[Math.floor(y*m.height)*m.width+Math.floor(x*m.width)]
  if(at(s.hair)||(photo?at(s.skin)!==FACE_SKIN:at(s.skin)!==255))return
  const col=Math.floor(x*w)
  const j=4*(Math.floor(y*h)*w+(reverse?w-1-col:col))
  return lab(data.subarray(j,j+3))
}
function center(rows){
  return [0,1,2].map(i=>{
    const a=rows.map(r=>r[i]).sort((x,y)=>x-y),n=a.length
    return round((a[n>>1]+a[(n-1)>>1])/2)
  })
}
export function visibleSkin(photo,render){
  const sites={},missing=[],pairs=[]
  const delta=(a,b)=>({...labDelta(a,b),da:round(b[1]-a[1]),db:round(b[2]-a[2])})
  for(const id of SKIN_SITES){
    const left=[],right=[]
    let total=0,p=0,r=0
    for(let y=-10;y<=10;y++)for(let x=-10;x<=10;x++){
      if(x*x+y*y>100)continue
      total++
      const a=sample(photo,id,x/100,y/100,true),b=sample(render,id,x/100,y/100,false)
      if(a)p++
      if(b)r++
      if(a&&b){left.push(a);right.push(b)}
    }
    const site=sites[id]={total,photoVisible:p,renderVisible:r,common:left.length,coverage:round(left.length/total),delta:null}
    if(left.length<20){missing.push(id);continue}
    const a=center(left),b=center(right)
    Object.assign(site,{photo:a,render:b,delta:delta(a,b)})
    pairs.push([a,b])
  }
  const a=pairs.length?center(pairs.map(p=>p[0])):null,b=pairs.length?center(pairs.map(p=>p[1])):null
  return {sites,missing,matchedSites:pairs.length,delta:a&&delta(a,b)}
}
