import {lab,SKIN_SITES} from './measures.js'
import {FACE_SKIN} from '../../../src/app/match-image/views.js'

const mean=a=>a.reduce((sum,x)=>sum+x,0)/a.length
const median=a=>{
  const b=a.slice().sort((x,y)=>x-y)
  return b.length?(b[b.length>>1]+b[(b.length-1)>>1])/2:null
}
export function pixel(s,id,u,v,photo){
  const {width:w,height:h,reverse}=s.pixels
  const {points:p,retry}=s
  const a=p?.[retry?263:33],b=p?.[retry?33:263],o=p?.[retry?({50:280,280:50}[id]??id):id]
  if(!a||!b||!o||!s.skin?.data||!s.hair?.data)return
  const dx=b.x-a.x,dy=b.y-a.y
  const x=.5+(o.x+u*dx-v*dy)*h/w,y=.5-o.y-u*dy-v*dx
  if(!(x>=0&&x<1&&y>=0&&y<1))return
  const at=m=>m.data[Math.floor(y*m.height)*m.width+Math.floor(x*m.width)]
  if(at(s.hair)||at(s.skin)!==(photo?FACE_SKIN:255))return
  const col=Math.floor(x*w)
  return 4*(Math.floor(y*h)*w+(reverse?w-1-col:col))
}
const rgb=(image,i)=>image.data.subarray(i,i+3)
function center(rows){
  return [0,1,2].map(i=>median(rows.map(p=>p[i])))
}

// Each physical pixel belongs to at most one half in each disc. Keep the
// same input offsets and exact rendered coordinates across all trials.
export function support(photo,shown,hidden){
  const coverage={},sites=[],nose=[]
  for(const id of [...SKIN_SITES,1]){
    const halves=[[],[]],src=new Set(),dst=new Set()
    for(let y=-10;y<=10;y++)for(let x=-10;x<=10;x++){
      if(x*x+y*y>100)continue
      const args=[id,x/100,y/100]
      const i=pixel(photo,...args,true),j=pixel(shown,...args,false)
      if(i==null||j==null||pixel(hidden,...args,false)!==j||src.has(i)||dst.has(j))continue
      src.add(i);dst.add(j)
      if(id===1)nose.push(j)
      else halves[(x+y)&1].push({j,color:lab(rgb(photo.pixels,i))})
    }
    if(id===1)continue
    coverage[id]=halves.map(h=>h.length)
    if(halves.every(h=>h.length>=20))sites.push({id,halves:halves.map(h=>({
      target:center(h.map(r=>r.color)),indices:h.map(r=>r.j)
    }))})
  }
  const ids=sites.map(s=>s.id)
  return {coverage,nose,sites,ids,ok:ids.length>=3&&ids.includes(50)&&ids.includes(280)&&nose.length>=20}
}

export function score(sites,clip){
  const dl=sites.map(s=>s.render[0]-s.target[0])
  const cheek=id=>dl[sites.findIndex(s=>s.id===id)]
  return {sites,clip,bias:mean(dl),light:mean(dl.map(Math.abs)),gradient:Math.abs(cheek(50)-cheek(280)),
    chroma:mean(sites.map(({render:r,target:t})=>Math.hypot(r[1]-t[1],r[2]-t[2]))),
    relative:mean(dl.map(x=>Math.abs(x-mean(dl))))}
}
export function measure(grid,image,half){
  const clip=grid.nose.filter(i=>Math.max(...rgb(image,i))>=250).length/grid.nose.length
  return score(grid.sites.map(({id,halves})=>{
    const {target,indices}=halves[half]
    return {id,target,render:center(indices.map(i=>lab(rgb(image,i))))}
  }),clip)
}
export function group(sites){
  const cheek=id=>sites.find(s=>s.id===id).target[0]
  const contrast=Math.abs(cheek(50)-cheek(280))
  return contrast>=6?'directional':mean(sites.map(s=>s.target[0]))>=70?'bright':contrast<=3?'even':'other'
}
export function verdict(rows){
  const drift=rows.filter(([a,b])=>a.drift||b.drift).map(([a])=>a.key)
  const files=new Map()
  for(const [a,b] of rows){
    if(a.labels.some(l=>l==='beard'||l==='handOnFace')||!a.scores)continue
    if(!files.has(a.file)||a.key.endsWith('-face'))files.set(a.file,[a,b])
  }
  const all=[...files.values()],targets=r=>['directional','bright'].includes(r[0].group)
  const even=r=>r[0].group==='even',dir=r=>r[0].group==='directional'
  const valid=all.filter(([a,b])=>b.scores&&a.ids.join()===b.ids.join())
  const t=valid.filter(targets),d=valid.filter(dir),e=valid.filter(even)
  const counts={targets:t.length,directional:d.length,even:e.length,firstTargets:all.filter(targets).length,firstEven:all.filter(even).length}
  const enough=t.length>=12&&d.length>=6&&e.length>=8&&
    t.length>=.8*counts.firstTargets&&e.length>=.8*counts.firstEven
  const health=drift.length?{status:'STOP',reason:'geometry or pigment changed',drift}:
    enough?{}:{status:'INCONCLUSIVE',reason:'missing support'}
  if(!t.length)return {counts,...health}
  const pair=(r,k,m)=>mean(r.map(x=>x.scores[k][m]))
  const med=(list,k,m)=>median(list.map(r=>pair(r,k,m)))
  const delta=(list,k,j,m,abs=false)=>median(list.map(r=>{
    const diff=pair(r,k,m)-pair(r,j,m)
    return abs?Math.abs(diff):diff
  }))
  function metric(list,m,fraction){
    const floor=median(list.map(([a,b])=>Math.abs(a.scores.exposure[m]-b.scores.exposure[m])))
    const base=med(list,'display',m),exposure=med(list,'exposure',m),fit=med(list,'fit',m)
    const gain=delta(list,'exposure','fit',m)
    return {floor,base,exposure,fit,gain,ok:base>=3&&base>2*floor&&fit<=(1-fraction)*exposure&&gain>Math.max(.25,2*floor)}
  }
  const light=metric(t,'light',.15),gradient=d.length?metric(d,'gradient',.20):null
  const factors={}
  for(const [name,a,b] of [['pipeline','studio','display'],['pipelineHidden','studioHidden','displayHidden'],
    ['hideHair','display','displayHidden'],['hideHairStudio','studio','studioHidden']]){
    const shift=delta(t,b,a,'bias',true),material=shift>Math.max(1,2*light.floor)
    factors[name]={shift,material,signed:delta(t,b,a,'bias'),before:med(t,a,'light'),after:med(t,b,'light'),
      explanatory:material&&med(t,b,'light')<=.8*med(t,a,'light')}
  }
  const interaction=median(t.map(r=>pair(r,'display','bias')-pair(r,'studio','bias')-pair(r,'displayHidden','bias')+pair(r,'studioHidden','bias')))
  const safety={clip:med(t,'fit','clip')-med(t,'display','clip'),chroma:delta(t,'fit','display','chroma'),
    evenL:delta(e,'fit','display','light'),evenGradient:delta(e,'fit','display','gradient')}
  const pass=enough&&light.ok&&gradient.ok&&safety.clip<=0&&safety.chroma<=.5&&safety.evenL<=.5&&safety.evenGradient<=.5
  const paired=valid.map(r=>({key:r[0].key,group:r[0].group,sites:r[0].ids,
    lightGain:pair(r,'exposure','light')-pair(r,'fit','light'),
    gradientGain:pair(r,'exposure','gradient')-pair(r,'fit','gradient'),
    clipChange:pair(r,'fit','clip')-pair(r,'display','clip')}))
  return {status:pass?'PASS':'STOP',...health,counts,light,gradient,factors,interaction,safety,paired}
}
