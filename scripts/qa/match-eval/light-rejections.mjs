import {join} from 'node:path'
import {isDeepStrictEqual} from 'node:util'
import {validate} from './light-replay.mjs'
import {publish} from './light-resume.mjs'

// Keep all three channels and all cells, including checks that follow
// the first failed assertion. Never write a diagnostic to a panel input.
export function comparison(reference,replay){
  const sites=[]
  for(const arm of ['studio','studioHidden','displayHidden','display','exposure','fit']){
    for(const id of reference.ids){
      const site=r=>r.scores?.[arm]?.sites.find(x=>x.id===id)
      const expected=site(reference),actual=site(replay)
      for(const field of ['target','render']){
        const a=expected[field][0],b=actual?.[field]?.[0]
        sites.push({arm,id,field,expected:a,actual:b??null,delta:Number.isFinite(b)?b-a:null})
      }
    }
  }
  const changed=Object.keys(reference.before).filter(k=>reference.before[k]!==replay.before?.[k])
  return {changed,sameCoverage:isDeepStrictEqual(reference.coverage,replay.coverage),sites}
}

export async function saveReplay(dir,reference,card,diagnostic){
  const file=join(dir,reference.key)
  let error
  try{validate(reference,card,{scoresOnly:diagnostic?.startsWith('control')})}catch(e){error=e}
  if(!error&&!diagnostic){
    await publish(file+'.json',card)
    return
  }
  const record={diagnostic,reason:error?.message??null,reference,replay:card,...comparison(reference,card)}
  const path=diagnostic?file+'.'+diagnostic+'.json':file+'.rejected.json'
  try{await publish(path,record)}catch(e){
    if(e.code!=='EEXIST'||diagnostic)throw e
    await publish(file+'.'+Date.now()+'.rejected.json',record)
  }
  if(error&&!diagnostic)throw error
  return record
}

export function describe(records,id=199){
  const results={}
  for(const arm of ['display','studio','displayHidden','exposure','fit']){
    const cell=r=>r.sites.find(x=>x.arm===arm&&x.id===id&&x.field==='render')
    const values=records.map(r=>cell(r).actual)
    const expected=cell(records[0]).expected
    const spread=values.every(Number.isFinite)?Math.max(...values)-Math.min(...values):null
    results[arm]={expected,values,spread,deltas:records.map(r=>cell(r).delta)}
  }
  return results
}
