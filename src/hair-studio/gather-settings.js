// Stable construction IDs. Saved strand bytes remain authoritative.
export const styles=[
  {id:'low',name:'Low ponytail'},
  {id:'twins',name:'Low pigtails'},
  {id:'plaits',name:'Twin twists'}
]
export const ranges={drop:[60,90],spacing:[78,98],length:[210,370],part:[-24,24],fringe:[-1,2]}
export function settingsFor(id){
  return {version:1,id,drop:78,spacing:87,length:310,part:-6,fringe:id==='twins'?0:2}
}
export function validGather(p){
  return p?.version===1&&styles.some(s=>s.id===p.id)&&
    Object.entries(ranges).every(([k,[lo,hi]])=>Number.isInteger(p[k])&&p[k]>=lo&&p[k]<=hi)
}
