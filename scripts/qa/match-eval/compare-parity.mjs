// node compare-parity.mjs keys.csv A repeat B [C D]  (keys.csv is a comma-separated argument)
import {isDeepStrictEqual as same} from 'node:util'
import {pathToFileURL} from 'node:url'
import {readParity} from './report.mjs'
import {runRenderer} from './renderer.mjs'

function decisions(row){
  const step=name=>row.steps.find(s=>s.region===name)
  const nose=step('nose')?.nose
  return {controls:row.parity.controls,camera:row.camera,regions:row.steps.map(s=>[s.region,s.skipped]),
    smile:step('face')?.face,expression:step('expression')?.expression,
    width:step('mouth')?.mouth?.value,appearance:step('appearance')?.info,
    nose:nose&&[nose.dx,nose.x,nose.start,nose.stop,nose.evaluations,nose.iterations],
    hair:step('hair')?.hair,renderTint:row.parity.renderTint}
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
      const values=r=>r.steps.map(s=>[s.mouth?.before,s.mouth?.after,s.mouth?.target,s.nose?.target,s.nose?.final])
      drift(values(row),values(other),readouts,'steps')
    }
  }
  const outside=[...new Set([...Object.keys(delta),...Object.keys(spread)])].filter(k=>
    !Number.isFinite(spread[k]??0)||(delta[k]??0)>(spread[k]??0)+1e-12)
  return {pass:!(changes.length||unstable.length||outside.length),changes,unstable,spread,delta,outside}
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
  if(!csv||![2,3,5].includes(dirs.length)||new Set(dirs).size!==dirs.length)throw Error('Provide keys A repeat B [C D]')
  const keys=csv.split(',')
  const renderers=await Promise.all(dirs.map(runRenderer))
  if(!renderers[0]||!renderers.every(r=>same(r,renderers[0])))throw Error('Renderer mismatch')
  const [a,r,b,c,d]=await Promise.all(dirs.map(dir=>readParity(dir,keys)))
  if(dirs.length===2){
    const baseline=a.map((x,i)=>{
      const y=r[i],before=decisions(x),after=decisions(y)
      if(!x.parity.legacy||y.parity.legacy||x.parity.arm!=='A'||y.parity.arm!=='A')throw Error('Provide legacy A then fixed A')
      return {key:x.image.key,fields:Object.keys(before).filter(k=>!same(before[k],after[k])),
        width:[before.width,after.width],nose:[before.nose?.[0],after.nose?.[0]],geometry:difference(x,y)}
    })
    console.log(JSON.stringify({baseline},null,2))
    return
  }
  const legacy=a[0].parity.legacy
  for(const [j,rows] of [a,r,b,c,d].entries())for(const row of rows??[]){
    const p=row.parity,arm='AABCD'[j]
    if(p.arm!==arm||p.legacy!==legacy||!p.controls||!Number.isFinite(p.tint)||p.probed!==(j>=2)||p.probeError)
      throw Error(row.image.key+' invalid arm/probe '+arm)
  }
  const result=compareParity(a,r,b)
  const pairs=a.map((x,i)=>{
    const row={key:x.image.key,BA:difference(x,b[i])}
    if(!same(x.geometry.camera,b[i].geometry.camera)||!same(x.geometry.camera,r[i].geometry.camera)){
      row.invalid='camera mismatch'
      result.pass=false
    }
    if(c){
      if(!same(x.parity.controls,c[i].parity.controls)||c[i].parity.renderTint!==x.parity.tint||
        d[i].parity.renderTint!==x.parity.tint||!same(x.geometry.camera,c[i].geometry.camera)||
        !same(x.geometry.camera,d[i].geometry.camera)){
        row.invalid='frozen fit, camera or tint mismatch'
        result.pass=false
      }
      const before=decisions(c[i]),after=decisions(d[i])
      Object.assign(row,{CA:difference(x,c[i]),DC:difference(c[i],d[i]),
        downstream:{width:[before.width,after.width],nose:[before.nose?.[0],after.nose?.[0]]}})
    }
    return row
  })
  console.log(JSON.stringify({legacy,...result,pairs},(_,v)=>v===Infinity?'incompatible':v,2))
  if(!result.pass)process.exitCode=1
}
if(import.meta.url===pathToFileURL(process.argv[1]).href){
  try{await main(...process.argv.slice(2))}
  catch(e){console.error(e.message);process.exitCode=2}
}
