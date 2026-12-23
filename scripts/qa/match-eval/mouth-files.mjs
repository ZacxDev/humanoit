import {randomUUID} from 'node:crypto'
import {mkdir,writeFile,utimes} from 'node:fs/promises'
import {join} from 'node:path'

const png=s=>Buffer.from(s.split(',')[1],'base64')
export async function saveCandidates(out,key,result,cards){
  const {frames,...capture}=result.mouthCapture
  delete result.mouthCapture
  const tried=result.steps.find(s=>s.mouthState?.tried)?.mouthState.tried
  if(!tried||frames.length!==2*tried.length)throw Error('Incomplete candidate capture: '+key)
  const analyst=join(out,'analysis'),dir=join(analyst,'masks')
  await mkdir(dir,{recursive:true,mode:0o700})
  const mapping={}
  for(const {index,stage,card,masks,...record} of frames){
    const t=tried[index],id=randomUUID()
    t.capture??={}
    if(t.capture[stage])throw Error('Duplicate capture')
    if(stage==='before'){
      record.sameGrid=!!record.read?.appearance?.grid&&JSON.stringify(record.read.appearance.grid)===JSON.stringify(t.read?.appearance?.grid)
    }
    t.capture[stage]={id,...record}
    cards.push({id,data:png(card)})
    const m=record.measures
    mapping[id]={key,index,recipe:t.name,stage,penetration:m.penetration,
      prediction:{contact:m.contact,left:m.left.contact,right:m.right.contact,lower:m.lowerExposed}}
    for(const [name,url] of Object.entries(masks))
      await writeFile(join(dir,id+'.'+name+'.png'),png(url),{mode:0o600})
  }
  result.mouthCapture=capture
  await writeFile(join(analyst,key+'.key.json'),JSON.stringify(mapping,null,2),{mode:0o600})
}

// Publish only after collection. File order and modification times must
// not reveal pairs, probe order or which subjects were run together.
export async function writeBlindSet(out,cards){
  const dir=join(out,'reviewer','crops')
  await mkdir(dir,{recursive:true,mode:0o700})
  const time=new Date()
  const labels={}
  for(const {id,data} of cards.sort((a,b)=>a.id.localeCompare(b.id))){
    const path=join(dir,id+'.png')
    await writeFile(path,data,{flag:'wx',mode:0o600})
    await utimes(path,time,time)
    labels[id]={contact:'',left:'',right:'',lower:'',cavity:'',lids:''}
  }
  await writeFile(join(out,'reviewer','labels.json'),JSON.stringify(labels,null,2),{mode:0o600})
}
