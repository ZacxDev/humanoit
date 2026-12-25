import {OPENING} from '../../../src/app/match-image/mouth-poses.js'
import {corners} from '../../../src/app/match-image/smile.js'

export function variants(head){
  const make=(name,remove,side)=>{
    const expression={...head.expression},rawExpression={...head.rawExpression}
    for(const key of remove)delete expression[key]
    if(side)rawExpression['mouthUpperLipRaise'+side]=.2
    return {name,head:{...head,expression,rawExpression}}
  }
  return [make('Current',[]),make('Closed',OPENING),make('Jaw off',['jawOpen']),
    make('Lips off',['upperLip','lowerLip']),make('Raise L',OPENING,'L'),make('Raise R',OPENING,'R')]
}

// Face detector coordinates in image heights, positive Y up. Read in
// viewer left-to-right order, with positive horizontal toward anatomical L.
export function seam(face){
  const p=face?.points,c=corners(face)
  if(!c)return null
  const a=p[face.retry?291:61],b=p[face.retry?61:291]
  const dx=b.x-a.x,dy=b.y-a.y,s=dx*dx+dy*dy
  const frame={x:(a.x+b.x)/2,y:(a.y+b.y)/2,dx,dy}
  const gaps=[80,81,82,13,312,311,310].map((u,i)=>{
    const v=[88,178,87,14,317,402,318][i]
    return p[u]?.confidence&&p[v]?.confidence?
      (dx*(p[u].y-p[v].y)-dy*(p[u].x-p[v].x))/s:null
  })
  return {frame,gaps:face.retry?gaps.reverse():gaps,corners:{L:c.left,R:c.right}}
}

export function toothBand(mask,rect,width,height,{x,y,dx,dy},kind){
  const norm=height*(dx*dx+dy*dy)
  let lo=Infinity,hi=-Infinity,sum=0,up=0,L=0,R=0
  for(let i=0;i<mask.length;i++){
    if(!(kind?mask[i]===kind:mask[i]===1||mask[i]===2))continue
    const u=rect.x+i%rect.w+.5-width/2-height*x
    const v=height/2-rect.y-Math.floor(i/rect.w)-.5-height*y
    const t=(dx*u+dy*v)/norm
    lo=Math.min(lo,t);hi=Math.max(hi,t);sum+=t
    up+=(dx*v-dy*u)/norm
    if(t>=0)L++
    else R++
  }
  const pixels=L+R
  return {pixels,L,R,centroidY:pixels?up/pixels:null,leftFraction:pixels?L/pixels:null,centroid:pixels?sum/pixels:null,
    span:pixels?hi-lo+(Math.abs(dx)+Math.abs(dy))/norm:0}
}

// Compare to manual annotations taken on fixed stations. Detector landmark
// pairs do not have fixed abscissas or necessarily share the same X.
export function fixedGaps(face){
  const p=face?.points
  const a=p?.[face.retry?291:61],b=p?.[face.retry?61:291]
  if(!a?.confidence||!b?.confidence)return null
  const dx=b.x-a.x,dy=b.y-a.y,s=dx*dx+dy*dy
  if(!(s>0))return null
  function contour(ids){
    if(face.retry)ids.reverse()
    if(ids.some(i=>!p[i]?.confidence))return null
    const path=ids.map(i=>{
      const u=p[i].x-a.x,v=p[i].y-a.y
      return {x:(dx*u+dy*v)/s-.5,y:(dx*v-dy*u)/s}
    })
    if(path.some((v,i)=>!Number.isFinite(v.x+v.y)||(i&&v.x<=path[i-1].x)))return null
    return path
  }
  const top=contour([78,191,80,81,82,13,312,311,310,415,308])
  const bottom=contour([78,95,88,178,87,14,317,402,318,324,308])
  const height=(path,x)=>{
    const i=path.findIndex(p=>p.x>=x)
    if(i===0&&path[0].x===x)return path[0].y
    if(i<=0)return NaN
    const l=path[i-1],r=path[i]
    return l.y+(r.y-l.y)*(x-l.x)/(r.x-l.x)
  }
  if(!top||!bottom)return null
  const gaps=[-3,-2,-1,0,1,2,3].map(k=>height(top,k/8)-height(bottom,k/8))
  return gaps.every(Number.isFinite)?gaps:null
}
