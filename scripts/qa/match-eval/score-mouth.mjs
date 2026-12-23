// Run only after the reviewer has frozen the complete label file.
// node scripts/qa/match-eval/score-mouth.mjs RUN LABELS.json
import {readFile,readdir} from 'node:fs/promises'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'

export function confusion(rows,field){
  let tp=0,tn=0,fp=0,fn=0,unclear=0,unknown=0
  for(const {truth,prediction} of rows){
    if(truth[field]==='unclear'){unclear++;continue}
    if(prediction[field]==null){unknown++;continue}
    if(prediction[field]){if(truth[field]==='yes')tp++;else fp++}
    else if(truth[field]==='yes')fn++
    else tn++
  }
  const recall=tp+fn?tp/(tp+fn):null
  return {tp,tn,fp,fn,unclear,unknown,precision:tp+fp?tp/(tp+fp):null,recall,
    balancedAccuracy:recall!=null&&tn+fp?(recall+tn/(tn+fp))/2:null}
}

if(import.meta.url===pathToFileURL(process.argv[1]).href){
  const [run,file]=process.argv.slice(2)
  const read=async p=>JSON.parse(await readFile(p,'utf8'))
  const labels=await read(file),all=[],dir=join(run,'analysis')
  for(const name of await readdir(dir)){
    if(!name.endsWith('.key.json'))continue
    for(const [id,entry] of Object.entries(await read(join(dir,name)))){
      const truth=labels[id]
      for(const k of ['contact','left','right','lower','cavity','lids'])
        if(!['yes','no','unclear'].includes(truth?.[k]))throw Error('Missing or invalid '+k+' for '+id)
      all.push({...entry,id,truth})
    }
  }
  if(!all.length||Object.keys(labels).length!==all.length)throw Error('Label count mismatch')
  const score=rows=>Object.fromEntries(['contact','left','right','lower'].map(k=>[k,confusion(rows,k)]))
  const grouped=k=>Object.fromEntries([...new Set(all.map(r=>r[k]))].map(v=>[v,score(all.filter(r=>r[k]===v))]))
  console.log(JSON.stringify({overall:score(all),byStage:grouped('stage'),byRow:grouped('key'),
    penetrationReview:all.filter(r=>r.penetration).map(r=>r.id)},null,2))
}
