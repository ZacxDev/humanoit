// Eval only. Upper L/R, lower depression, stretch, jaw, all in rig units.
const mean=a=>a.reduce((x,y)=>x+y,0)/a.length
const clamp=x=>Math.min(1,Math.max(0,x))
const valid=r=>r?.width>0&&r.gaps?.length===7&&r.gaps.every(Number.isFinite)&&
  Number.isFinite(r.corners?.L)&&Number.isFinite(r.corners?.R)
const supported=b=>b&&Number.isFinite(b.span)&&b.span>=0&&b.span<=1.25&&
  (!b.span||(Number.isFinite(b.centroid)&&Math.abs(b.centroid)<=.6&&
    Number.isFinite(b.leftFraction)&&clamp(b.leftFraction)===b.leftFraction))
const gap=r=>mean(r.gaps.map(x=>Math.max(0,x)))

export function openingHead(head,[L,R,lowerLip,stretch,jawOpen]){
  const expression={...head.expression,lowerLip,stretch,jawOpen}
  delete expression.upperLip
  return {...head,expression,rawExpression:{...head.rawExpression,mouthUpperLipRaiseL:L,mouthUpperLipRaiseR:R}}
}

export function score(t,r){
  if(!valid(t)||!valid(r)||!supported(t.band)||!supported(r.teeth?.all))return null
  const a=t.band,b=r.teeth.all
  const gaps=mean(t.gaps.map((x,i)=>Math.abs(Math.max(0,x)-Math.max(0,r.gaps[i]))))
  const corners=mean(['L','R'].map(k=>Math.abs(t.corners[k]-r.corners[k])))
  const span=Math.abs(a.span-b.span)
  const side=a.span&&b.span?Math.abs(a.centroid-b.centroid)+.5*Math.abs(a.leftFraction-b.leftFraction):0
  const width=Math.abs(t.width-r.width)
  return {gaps,corners,span,side,width,total:gaps+.10*span+.05*side+corners+width}
}

// Experimental preview only. A combined enamel mask cannot establish
// lower-row support. Preserve both projected extent and visible area.
export function previewEligible(target,original){
  return valid(target)&&valid(original)&&supported(target.band)&&target.band.span>0&&
    gap(target)>.02&&gap(target)-gap(original)>=.02-1e-12
}

export function previewSafe(original,next){
  const a=original.teeth?.lower,b=next.teeth?.lower
  return valid(next)&&gap(next)>gap(original)&&
    [a?.pixels,b?.pixels,a?.span,b?.span].every(v=>Number.isFinite(v)&&v>=0)&&
    b.pixels<=a.pixels&&b.span<=a.span
}

export async function searchOpening(head,target,read,{preview=false}={}){
  const original=await read(head,'Current')
  const base=score(target,original)
  const keep=reason=>({changed:false,reason,original,final:original,base,loss:base})
  if(!base||!Number.isFinite(original.teeth.lower?.pixels)||target.uncertain)return keep('unsupported')
  if(preview&&!previewEligible(target,original))return keep('no supported opening')
  const e=head.expression??{},u=e.upperLip??0
  if(head.smileStyle?.gumExposure||Object.keys(head.rawExpression??{}).some(k=>/mouth.*(LipRaise|LipDepress|Stretch|Bite)|jawOpen/.test(k)))
    return keep('manual override')
  const start=[u,u,e.lowerLip??0,e.stretch??0,e.jawOpen??0]
  const seen=new Set([start.join()])
  let best=base,pose=start,winningRead=original
  const acceptable=(r,s)=>s&&(!preview||previewSafe(original,r))&&s.corners<=base.corners+.005&&s.width<=base.width+.005&&
    s.gaps<=base.gaps+.005&&s.span<=base.span+.02&&
    (target.band.span===0||r.teeth.all.span>0)&&
    (target.band.span>0||r.teeth.all.span===0)&&
    Number.isFinite(r.teeth.lower?.pixels)&&
    (target.lower||original.teeth.lower.pixels||!r.teeth.lower.pixels)&&
    (!original.teeth.lower.pixels||!target.open||r.teeth.lower.pixels>0)&&
    (!target.open||gap(r)>=Math.min(gap(original),gap(target)*.75))
  async function trial(values){
    const x=values.map(v=>+clamp(v).toFixed(4))
    if(seen.has(x.join()))return
    seen.add(x.join())
    const r=await read(openingHead(head,x),'Trial')
    const s=score(target,r)
    if(acceptable(r,s)&&s.total<best.total){best=s;pose=x;winningRead=r}
  }
  const [l,r,d,s,j]=start
  for(const x of [[0,0,0,0,0],[l,r,d,s,0],[0,0,0,s,j],[.2,0,0,0,0],[0,.2,0,0,0]])await trial(x)
  // A common step can cross a symmetric plateau. The two sides can then diverge.
  for(const step of [.2,.08]){
    for(const slots of [[0,1],[0],[1],[2],[3],[4]]){
      const center=pose
      for(const sign of [1,-1])await trial(center.map((v,i)=>slots.includes(i)?v+sign*step:v))
    }
  }
  // Interpolate along the accepted ray when the two reads bracket
  // the target. Keep the actual render, never an interpolated score.
  if(pose!==start){
    const travel=gap(winningRead)-gap(original)
    const t=(gap(target)-gap(original))/travel
    if(t>0&&t<1)await trial(start.map((v,i)=>v+t*(pose[i]-v)))
  }
  if(best.total>=base.total-.002)return keep('no supported gain')
  const candidate=openingHead(head,pose)
  const final=await read(candidate,'Recheck')
  const loss=score(target,final)
  if(!acceptable(final,loss)||loss.total>=base.total-.002)return keep('failed recheck')
  return {changed:true,original,base,final,loss,pose}
}

// Pixel centres in mouth spans. Class 7 is enamel in the archived face parser.
export function photoBand(labels,size,a,b){
  const dx=b[0]-a[0],dy=b[1]-a[1],norm=dx*dx+dy*dy
  if(!(norm>=30*30))return null
  const xs=[]
  for(let i=0;i<labels.length;i++)if(labels[i]===7){
    const u=i%size-a[0],v=Math.floor(i/size)-a[1]
    const x=(dx*u+dy*v)/norm-.5,y=(dx*v-dy*u)/norm
    if(Math.abs(x)<=.55&&Math.abs(y)<=.5)xs.push(x)
  }
  if(!xs.length)return {span:0}
  if(xs.length<4)return null
  return {span:Math.max(...xs)-Math.min(...xs)+1/Math.sqrt(norm),
    centroid:mean(xs),leftFraction:xs.filter(x=>x>=0).length/xs.length}
}
