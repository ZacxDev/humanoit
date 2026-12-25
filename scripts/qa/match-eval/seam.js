import {OPENING} from '../../../src/app/match-image/mouth-poses.js'
export {seam,toothBand} from '../../../src/app/match-image/seam.js'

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
