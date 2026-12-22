// Offline only. Measure each trial from the SAME baseline, changing one
// control at a time. A proposal is a local linear prediction. Check it on
// the native rig and inspect protected features before keeping any change.
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {z} from 'zod'
import {step} from '../../src/precision/solve/step.js'

const name=z.string().min(1).max(128).refine(s=>s.trim()===s&&s!=='__proto__')
const input=z.strictObject({
  features:z.record(name,z.strictObject({baseline:z.number(),target:z.number(),tolerance:z.number().positive()})),
  probes:z.array(z.strictObject({
    id:name,min:z.number(),max:z.number(),value:z.number(),step:z.number().positive(),
    label:z.string().optional(),unit:z.string().optional(),group:z.string().optional(),readOnly:z.literal(false).optional(),
    trial:z.number(),measured:z.record(name,z.number())
  })).min(1).max(128)
})

function quantize({value,step,trial,min,max},candidate){
  // Current values can be off-grid (a fit or a preset). Keep the baseline
  // as an option, so a zero response never changes a slider by rounding.
  const span=Math.abs(trial-value)
  const low=Math.ceil(Math.max(min,value-span)/step-1e-9),high=Math.floor(Math.min(max,value+span)/step+1e-9)
  if(low>high)return value
  const index=Math.max(low,Math.min(high,Math.round(candidate/step)))
  const snapped=Number((index*step).toPrecision(14))
  if(snapped<min||snapped>max||Math.abs(snapped-value)>span+1e-10*step||
    Math.abs(snapped-candidate)>=Math.abs(value-candidate))return value
  return snapped
}

export function propose(study){
  const {features,probes}=input.parse(study)
  const keys=Object.keys(features)
  if(!keys.length)throw Error('Provide at least one named feature.')
  const ids=new Set(),noResponse=[]
  const rhs=keys.map(k=>(features[k].target-features[k].baseline)/features[k].tolerance)
  // A coefficient of +1 reproduces the measured trial, even if its value
  // was lower. Normalize rows by tolerance to compare e.g. mm and pixels.
  const cols=probes.map(({id,min,max,value,trial,step,measured})=>{
    if(ids.has(id))throw Error('Duplicate control: '+id)
    ids.add(id)
    if(value<min||value>max||trial<min||trial>max||trial===value||
      !Number.isFinite(trial-value)||!Number.isSafeInteger(Math.round(trial/step))||
      step===1&&!Number.isInteger(trial))throw Error('Check bounds and trial value for '+id)
    if(Object.keys(measured).length!==keys.length||keys.some(k=>!Object.hasOwn(measured,k)))
      throw Error('Measure every named feature and no others for '+id)
    const col=keys.map(k=>(measured[k]-features[k].baseline)/features[k].tolerance)
    if(col.every(v=>v===0))noResponse.push(id)
    return col
  })
  const params=probes.map(({min,max,value,trial})=>{
    const delta=trial-value
    const reverse=(delta>0?min-value:max-value)/delta
    return {lo:Math.max(-1,reverse),hi:1}
  })
  const solution=step(cols,rhs,probes.map(()=>0),params,.05)
  const changes=[],oppositeDirection=[],regressions=[]
  const predicted=rhs.map(v=>-v)
  probes.forEach((p,i)=>{
    const {id,value:expected,trial}=p
    const value=quantize(p,expected+solution[i]*(trial-expected))
    if(value===expected)return
    const fraction=(value-expected)/(trial-expected)
    if(fraction<0)oppositeDirection.push(id)
    changes.push({id,expected,value})
    cols[i].forEach((v,j)=>predicted[j]+=fraction*v)
  })
  const loss=v=>v.reduce((s,x)=>s+x*x,0)
  if(![loss(rhs),loss(predicted),...solution].every(Number.isFinite))
    throw Error('Check numerical scale and tolerances.')
  // Independent rounding of two coupled controls can erase the benefit.
  const improves=loss(predicted)<loss(rhs)*(1-1e-12)
  if(!improves){changes.length=0;oppositeDirection.length=0}
  const residuals=Object.fromEntries(keys.map((k,i)=>{
    const {baseline,target,tolerance}=features[k],before=baseline-target
    const after=improves?predicted[i]*tolerance:before
    if(!Number.isFinite(after))throw Error('Check numerical scale of '+k)
    if(Math.abs(after)>Math.abs(before)+1e-12*tolerance)regressions.push(k)
    return [k,{before,predicted:after,tolerance}]
  }))
  return {changes,residuals,noResponse,oppositeDirection,regressions}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const file=process.argv[2]
    const study=JSON.parse(readFileSync(!file||file==='-'?0:file,'utf8'))
    console.log(JSON.stringify(propose(study),null,2))
  }catch(error){
    console.error(error.message)
    process.exitCode=1
  }
}
