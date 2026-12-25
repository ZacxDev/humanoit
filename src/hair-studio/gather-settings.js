// Stable construction IDs. Saved strand bytes remain authoritative.
export const styles=[
  {id:'low',name:'Low ponytail'},
  {id:'twins',name:'Low pigtails'}
]
export const ranges={drop:[60,90],spacing:[78,98],length:[210,370],part:[-24,24],fringe:[-1,2]}
export function settingsFor(id,saved,asset){
  const options={version:1,id,drop:78,spacing:87,length:310,part:-6,fringe:id==='twins'?0:2}
  if(validSavedGather(saved)&&saved.id===id&&saved.asset===asset){
    for(const key of Object.keys(ranges))options[key]=saved[key]
  }
  return options
}
export function validGather(p){
  return p?.version===1&&styles.some(s=>s.id===p.id)&&
    Object.keys(p).every(k=>k==='version'||k==='id'||Object.hasOwn(ranges,k))&&
    Object.entries(ranges).every(([k,[lo,hi]])=>Number.isInteger(p[k])&&p[k]>=lo&&p[k]<=hi)
}

export function validSavedGather(saved){
  if(typeof saved?.asset!=='string'||!/^[0-9a-f]{64}$/.test(saved.asset))return false
  const {asset,...options}=saved
  return validGather(options)
}
