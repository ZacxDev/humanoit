// Pure source census. No render, material score or review result selects a row.
export function support(face,front,labels){
  if(labels.some(l=>['beard','handOnFace','monochrome'].includes(l)))return {skip:'excluded label'}
  if(!front||face?.crop)return {skip:'no front'}
  const p=face.points
  if(![61,291,0,13,14,17].every(i=>p[i]?.confidence>0))return {skip:'clipped'}
  const a=p[61],b=p[291],dx=b.x-a.x,dy=b.y-a.y,d=Math.hypot(dx,dy)
  const width=d*face.photo.height
  if(width<80)return {skip:'width',width}
  const thickness=Math.abs(dx*(p[17].y-p[14].y)-dy*(p[17].x-p[14].x))*face.photo.height/d
  return {width,thickness,...(thickness<8?{skip:'thickness'}:{})}
}
export function unique(rows){
  const files=new Map()
  for(const row of rows)if(!row.skip&&(!files.has(row.file)||row.key.endsWith('-face')))files.set(row.file,row)
  return [...files.values()]
}
export function agreement(rows){
  const stats={}
  for(const label of ['glossy','matte']){
    const all=rows.filter(r=>r.label===label),valid=all.filter(r=>Number.isFinite(r.proxy))
    const correct=valid.filter(r=>(r.proxy>=51)===(label==='glossy')).length
    stats[label]={n:all.length,traced:valid.length,correct,recall:valid.length?correct/valid.length:null}
  }
  const list=Object.values(stats)
  const enough=list.every(x=>x.traced>=6&&x.traced>=.8*x.n)
  const balanced=list.every(x=>x.traced)?(stats.glossy.recall+stats.matte.recall)/2:null
  const status=!enough?'INCONCLUSIVE':balanced>=.75&&list.every(x=>x.recall>=2/3)?'CHECK MATCH SUPPORT':'STOP'
  return {...stats,balanced,status}
}

export function majority(votes){
  if(votes.length!==3||votes.some(x=>!['glossy','matte','unclear'].includes(x)))throw Error('Expected three source judgments')
  return votes.find(x=>votes.filter(y=>y===x).length>=2)??'unclear'
}
