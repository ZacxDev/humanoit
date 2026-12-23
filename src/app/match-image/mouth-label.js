// The provider supplies a decision without access to the file, detection or project.
// There is no live provider or transport in this release.
export const noMouthLabel=async()=>null

const confidence=['low','medium','high']
export function acceptedMouthLabel(value){
  const runs=Array.isArray(value)?value:[value]
  if(Array.isArray(value)&&runs.length!==2)return null
  const label=runs[0]?.label
  if(!['closed','upper','open','bite'].includes(label))return null
  let weakest=2
  for(const run of runs){
    if(run?.label!==label||run.error||(run.status!=null&&run.status!=='succeeded'))return null
    weakest=Math.min(weakest,confidence.indexOf(run.confidence))
  }
  if(weakest<0||(label==='bite'&&weakest!==2))return null
  return {label,confidence:confidence[weakest]}
}
