// Compare a sweep run with the baseline on the same images: median |error|
// per measure (reliable rows only) and the images whose value moved.
//   node scripts/qa/match-eval/compare.mjs <baselineDir> <sweepDir> [measure,...] [--allow-renderer-mismatch] [--allow-mode-mismatch]
// Both runs must have the same WebGL renderer and the same fit mode (full or
// --pose-only; meta.json), unless forced.
import {pathToFileURL} from 'node:url'
import {SCALARS,isReliable} from './measures.js'
import {readRows} from './report.mjs'
import {POSE_GROUPS,poseRowMeans} from './pose.js'
import {runRenderer,rendererMismatch,FORCE_FLAG} from './renderer.mjs'
import {runPoseOnly,modeMismatch,MODE_FORCE_FLAG} from './mode.mjs'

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
  out.pose=comparePose(base,sweep)
  return out
}

// Pose: per group, the median |error| over samples present in BOTH runs (same
// row and side), and per row the arm mean that moved by more than 1 degree.
// A row whose pose render never settled in either run is left out, as in
// pose.js poseAggregate.
const mag=v=>v==null?null:typeof v==='object'?v.d:Math.abs(v)
export function comparePose(base,sweep){
  const b=new Map(base.filter(r=>!r.poseUnstable).map(r=>[r.key,r.score?.pose])),out={groups:{},rows:[]}
  sweep=sweep.filter(r=>!r.poseUnstable)
  for(const [g,keys] of Object.entries(POSE_GROUPS)){
    const pairs=[]
    for(const r of sweep)for(const k of keys){
      const x=mag(b.get(r.key)?.[k]),y=mag(r.score?.pose?.[k])
      if(Number.isFinite(x)&&Number.isFinite(y))pairs.push([x,y])
    }
    if(pairs.length)out.groups[g]={n:pairs.length,base:+median(pairs.map(p=>p[0])).toFixed(2),sweep:+median(pairs.map(p=>p[1])).toFixed(2)}
  }
  for(const r of sweep){
    const x=poseRowMeans(b.get(r.key)).arms,y=poseRowMeans(r.score?.pose).arms
    if(Number.isFinite(x)&&Number.isFinite(y)&&Math.abs(y-x)>1)out.rows.push([r.key,x,y])
  }
  out.rows.sort((p,q)=>(q[2]-q[1])-(p[2]-p[1]))
  return out
}

if(import.meta.url===pathToFileURL(process.argv[1]).href){
  const args=process.argv.slice(2),force=args.includes(FORCE_FLAG),forceMode=args.includes(MODE_FORCE_FLAG)
  const [baseDir,sweepDir,only]=args.filter(a=>a!==FORCE_FLAG&&a!==MODE_FORCE_FLAG)
  const why=rendererMismatch(await runRenderer(baseDir),await runRenderer(sweepDir))
  if(why&&!force){console.error(`refused: ${why}. Pass ${FORCE_FLAG} to compare anyway.`);process.exit(2)}
  if(why)console.error(`WARNING ${why}`)
  const mode=modeMismatch(await runPoseOnly(baseDir),await runPoseOnly(sweepDir))
  if(mode&&!forceMode){console.error(`refused: ${mode}. Pass ${MODE_FORCE_FLAG} to compare anyway.`);process.exit(2)}
  if(mode)console.error(`WARNING ${mode}`)
  console.log(JSON.stringify(compare(await readRows(baseDir),await readRows(sweepDir),only?.split(',')),null,1))
}
