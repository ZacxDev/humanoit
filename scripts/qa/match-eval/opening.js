import {optimizeOpening,searchOpening as guarded} from '../../../src/app/match-image/opening.js'
export {openingHead,score,photoBand,previewSafe,previewEligible} from '../../../src/app/match-image/opening.js'

const gap=r=>r.gaps.reduce((sum,x)=>sum+Math.max(0,x),0)/r.gaps.length

// Preserve the historical automatic and oracle policies for study replay.
export async function searchOpening(head,target,read,{preview=false}={}){
  if(target.uncertain){
    const current=await optimizeOpening(head,target,read,()=>null)
    return {...current,reason:'unsupported'}
  }
  if(preview)return guarded(head,target,read)
  return optimizeOpening(head,target,read,original=>r=>
    (target.band.span===0||r.teeth.all.span>0)&&
    (target.band.span>0||r.teeth.all.span===0)&&
    Number.isFinite(r.teeth.lower?.pixels)&&
    (target.lower||original.teeth.lower.pixels||!r.teeth.lower.pixels)&&
    (!original.teeth.lower.pixels||!target.open||r.teeth.lower.pixels>0)&&
    (!target.open||gap(r)>=Math.min(gap(original),gap(target)*.75)),
    ([l,r,d,s,j])=>[[0,0,0,0,0],[l,r,d,s,0],[0,0,0,s,j],[.2,0,0,0,0],[0,.2,0,0,0]])
}
