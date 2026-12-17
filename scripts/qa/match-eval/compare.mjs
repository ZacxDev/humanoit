// Compare a sweep run with the baseline on the same images: median |error|
// per measure (reliable rows only) and the images whose value moved.
//   node scripts/qa/match-eval/compare.mjs <baselineDir> <sweepDir> [measure,...]
import {pathToFileURL} from 'node:url'
import {SCALARS,isReliable} from './measures.js'
import {readRows} from './report.mjs'

const median=a=>{if(!a.length)return null;const s=[...a].sort((x,y)=>x-y),m=s.length>>1;return s.length%2?s[m]:(s[m-1]+s[m])/2}
const family=k=>k.split('.')[0].replace(/Raw$/,'')

export function compare(base,sweep,only){
  const keys=new Set(sweep.map(r=>r.key)),b=new Map(base.filter(r=>keys.has(r.key)).map(r=>[r.key,r]))
  const out={errors:sweep.filter(r=>r.notes).map(r=>[r.key,r.notes]),measures:{}}
  for(const [k,get] of SCALARS){
    if(only&&!only.includes(k))continue
    const pairs=sweep.map(r=>[r.key,get(b.get(r.key)?.score??{}),get(r.score),isReliable(family(k),r.flags)])
      .filter(([,x,y,ok])=>ok&&Number.isFinite(x)&&Number.isFinite(y))
    if(!pairs.length)continue
    out.measures[k]={n:pairs.length,base:+median(pairs.map(p=>Math.abs(p[1]))).toFixed(2),sweep:+median(pairs.map(p=>Math.abs(p[2]))).toFixed(2),
      moved:pairs.filter(([,x,y])=>x!==y).map(([key,x,y])=>key+' '+x+'→'+y)}
  }
  return out
}

if(import.meta.url===pathToFileURL(process.argv[1]).href){
  const [baseDir,sweepDir,only]=process.argv.slice(2)
  console.log(JSON.stringify(compare(await readRows(baseDir),await readRows(sweepDir),only?.split(',')),null,1))
}
