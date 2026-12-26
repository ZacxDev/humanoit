// Public diagnostic only. All positions use the detector's y-up convention.
import {mouthIndices,mouthActivation,blendshapesOf} from '../../../src/app/match-image/expression.js'
const chain=[93,132,58,172,136,150,149,176,148,152,377,400,378,379,365,397,288,361,323]
const sparse=[234,136,148,152,377,365,454]
const region=i=>[234,454,93,323,132,361].includes(i)?'cheek':
  [175,152,148,377].includes(i)?'chin':[136,365,58,288,172,397].includes(i)?'jaw':
  chain.includes(i)?'border':'lip'

export function evidence(view,data,full){
  const b=blendshapesOf(data),mouth=view.mouth
  const marks=full.filter(m=>mouthIndices.has(m.index)||[234,454].includes(m.index)).map(({index,weight})=>{
    const actual=view.marks.find(row=>row.index===index)?.weight??0
    const reason=!data.points[index]?.confidence?'unobserved':mouthIndices.has(index)&&!mouth?'cutoff':!actual?'outline replaces vertex':
      actual<weight?'attenuated':'kept'
    return {index,region:region(index),weight:actual,base:weight,reason}
  })
  const outline=(view.outline?.samples??[]).map((sample,index)=>{
    const native=sample.region
    const weight=view.sampleWeights?.[index]??view.regionWeights?.[native]??1
    let nearest=null,best=Infinity
    if(view.angle==='Front')for(const i of chain){
      const p=data.points[i]
      if(!p?.confidence)continue
      const d=Math.hypot(sample.x-p.x,sample.y-p.y)
      if(d<best){best=d;nearest=i}
    }
    const rule=view.sampleWeights?'corner line':view.regionWeights?.[native]!=null?'region fallback':'full'
    return {index,native,nearest,region:nearest==null?(native==='under'?'border':native):region(nearest),
      observed:sample.observed??null,weight,reason:rule+(weight===0?' cutoff':weight<1?' attenuated':' kept')}
  })
  const counts=rows=>{
    const out={}
    for(const {region,weight,reason} of rows){
      const r=out[region]??={total:0,zero:0,reasons:{}}
      r.total++
      if(!weight)r.zero++
      r.reasons[reason]=(r.reasons[reason]??0)+1
    }
    return out
  }
  return {angle:view.angle,activation:mouthActivation(b),mouthWeight:mouth,
    smile:((b?.mouthSmileLeft??0)+(b?.mouthSmileRight??0))/2,blendshapes:b,
    marks,outline,counts:{marks:counts(marks),outline:counts(outline)},
    silent:!outline.length?null:outline.filter(r=>!r.weight).length/outline.length}
}

// Interpolate both sides at heights along the cheek-to-chin axis. The
// chin sagitta is perpendicular distance to its chord, divided by chord.
export function contour(points,dense=false){
  const ids=dense?chain:sparse
  if(![...ids,33,263,234,454,10,2].every(i=>{
    const p=points?.[i]
    return p&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&p.confidence!==0
  }))return null
  const a=points[33],b=points[263],sign=b.x<a.x?-1:1
  const dx=sign*(b.x-a.x),dy=sign*(b.y-a.y)
  const p={}
  for(const i of [...ids,234,454,10,2]){
    const {x,y}=points[i]
    p[i]=[dx*x+dy*y,dx*y-dy*x]
  }
  const width=Math.abs(p[454][0]-p[234][0]),top=(p[454][1]+p[234][1])/2
  const [x,y]=p[152],height=p[10][1]-y
  if(!(width>0&&top>y&&height>0))return null
  const out={}
  for(const t of [35,60,80]){
    const line=top+(y-top)*t/100,xs=[]
    for(let j=1;j<ids.length;j++){
      const [u,v]=p[ids[j-1]],[r,s]=p[ids[j]]
      if((v>line)!==(s>line))xs.push(u+(r-u)*(line-v)/(s-v))
    }
    if(xs.length<2)return null
    out['jaw'+t]=100*(Math.max(...xs)-Math.min(...xs))/width
  }
  const [u,v]=p[148],[r,s]=p[377],sq=(u-r)**2+(v-s)**2
  if(!(sq>0))return null
  return {...out,chin:100*Math.abs((x-u)*(s-v)-(y-v)*(r-u))/sq,lower:100*(p[2][1]-y)/height}
}
export function distance(a,b){
  if(!a||!b)return null
  const value=['jaw35','jaw60','jaw80','chin','lower'].reduce((sum,k)=>sum+Math.abs(a[k]-b[k]),0)/5
  return Number.isFinite(value)?value:null
}
