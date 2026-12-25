// node compare-parity.mjs keys.csv A repeat B|repeat  (keys.csv is a comma-separated argument)
import {isDeepStrictEqual as same} from 'node:util'
import {pathToFileURL} from 'node:url'
import {readParity} from './report.mjs'
import {runRenderer} from './renderer.mjs'

export function decisions(row){
  const step=name=>row.steps.find(s=>s.region===name)
  const nose=step('nose')?.nose,hair=step('hair')?.hair
  const info=step('appearance')?.info
  return {controls:row.parity.controls,regions:row.steps.map(s=>[s.region,s.skipped]),
    smile:step('face')?.face,expression:step('expression')?.expression,
    width:step('mouth')?.mouth?.value,appearance:info&&Object.fromEntries(
      Object.entries(info).map(([k,v])=>[k,[v.changed,v.reason]])),
    nose:nose&&[nose.dx,nose.x,nose.start,nose.stop,nose.evaluations,nose.iterations],
    hair:hair&&[hair.color,hair.style,hair.path,hair.why,hair.draftError]}
}

// Maximum absolute repeat spread for each readout across the same cohort.
// Pool landmark coordinates by axis, not across different physical units.
function drift(a,b,out,path=''){
  if(a===b)return
  if(typeof a==='number'&&typeof b==='number'){
    const k=path.replace(/\.points\.\d+\./g,'.points.')
    out[k]=Math.max(out[k]??0,Math.abs(a-b))
  }else if(a&&b&&typeof a==='object'&&typeof b==='object'&&Array.isArray(a)===Array.isArray(b)){
    for(const k of new Set([...Object.keys(a),...Object.keys(b)]))drift(a[k],b[k],out,path+'.'+k)
  }else out[path]=Infinity
}

export function compareParity(base,repeat,probe){
  const spread={},delta={},changes=[],unstable=[]
  for(const [i,row] of base.entries()){
    const key=row.image.key
    for(const [other,errors,readouts] of [[repeat[i],unstable,spread],[probe[i],changes,delta]]){
      if(key!==other.image.key)throw Error('Unpaired rows')
      const a=decisions(row),b=decisions(other)
      const fields=Object.keys(a).filter(k=>!same(a[k],b[k]))
      if(fields.length)errors.push({key,fields,width:[a.width,b.width],nose:[a.nose?.[0],b.nose?.[0]]})
      for(const name of ['render','poseRender','geometry'])drift(row[name],other[name],readouts,name)
      const values=r=>r.steps.map(s=>[s.mouth?.before,s.mouth?.after,s.mouth?.target,s.nose?.target,s.nose?.final,
        s.hair?.measure,s.info&&Object.fromEntries(Object.entries(s.info).map(([k,v])=>[k,v.scale]))])
      drift(values(row),values(other),readouts,'steps')
    }
  }
  const outside=[...new Set([...Object.keys(delta),...Object.keys(spread)])].filter(k=>
    !Number.isFinite(spread[k]??0)||(delta[k]??0)>(spread[k]??0)+1e-12)
  const status=changes.length||unstable.length?'decision-change':
    outside.some(k=>spread[k]===Infinity||delta[k]===Infinity)?'invalid':
    outside.length?'numeric-drift':'pass'
  return {pass:status==='pass',status,changes,unstable,spread,delta,outside}
}

function difference(a,b){
  const out={}
  for(const column of ['neutralMM','posedPx','detectorPx']){
    const x=a.geometry[column],y=b.geometry[column]
    out[column]=Object.fromEntries(Object.keys(x).map(k=>[k,Number.isFinite(x[k])&&Number.isFinite(y[k])?y[k]-x[k]:null]))
  }
  return out
}

async function main(csv,...dirs){
  if(!csv||dirs.length!==3||new Set(dirs).size!==dirs.length)throw Error('Provide keys and three distinct runs: A repeat B or A repeat repeat')
  const keys=csv.split(',')
  const renderers=await Promise.all(dirs.map(runRenderer))
  if(!renderers[0]||!renderers.every(r=>same(r,renderers[0])))throw Error('Renderer mismatch')
  const [a,r,b]=await Promise.all(dirs.map(dir=>readParity(dir,keys)))
  const selfCheck=b[0].parity.arm==='A'
  for(const [j,rows] of [a,r,b].entries())for(const row of rows){
    const p=row.parity,arm=j===2&&!selfCheck?'B':'A'
    if(p.arm!==arm||p.legacy||!p.controls||p.probed!==(arm==='B')||p.probeError)
      throw Error(row.image.key+' invalid arm/probe '+arm)
  }
  const result=compareParity(a,r,b)
  const pairs=a.map((x,i)=>{
    const row={key:x.image.key,BA:difference(x,b[i])}
    if([r[i],b[i]].some(y=>!same(x.camera,y.camera)||!same(x.geometry.camera,y.geometry.camera))){
      row.invalid='camera mismatch'
      if(result.status!=='decision-change')result.status='invalid'
      result.pass=false
    }
    return row
  })
  console.log(JSON.stringify({...result,selfCheck,pairs},(_,v)=>v===Infinity?'incompatible':v,2))
  process.exitCode={pass:0,'decision-change':1,invalid:2,'numeric-drift':3}[result.status]
}
if(import.meta.url===pathToFileURL(process.argv[1]).href){
  try{await main(...process.argv.slice(2))}
  catch(e){console.error(e.message);process.exitCode=2}
}
