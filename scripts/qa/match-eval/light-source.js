import {pixel} from './light-score.js'
import {lab,SKIN_SITES} from './measures.js'
import {classify} from '../../../src/app/match-image/classify.js'

export function qualify(coverage,oddL,nose,frontFit){
  const sites=SKIN_SITES.filter(id=>coverage[id].every(n=>n>=20)&&Number.isFinite(oddL[id]))
  const gradient=[50,280].every(i=>Number.isFinite(oddL[i]))?Math.abs(oddL[50]-oddL[280]):null
  const meanL=sites.length?sites.reduce((s,i)=>s+oddL[i],0)/sites.length:null
  const reason=!frontFit?'no reliable front close-up':
    !sites.includes(50)||!sites.includes(280)?'missing cheek support':
    sites.length<3?'fewer than three supported sites':nose<20?'insufficient nose support':
    gradient>=6?'directional':meanL>=70?'high-key':gradient>3?'gradient above 3':'even'
  return {frontFit,coverage,oddL,sites,nose,gradient,meanL,qualified:reason==='even',reason}
}

export function screen(found){
  const {face,segment:skin,hair}=found,c=classify(found)
  const source={points:face?.points,retry:face?.retry,pixels:face?.photo,skin,hair}
  const coverage={},oddL={}
  let nose=0
  for(const id of [...SKIN_SITES,1]){
    const seen=new Set(),odd=[]
    if(source.pixels)for(let y=-10;y<=10;y++)for(let x=-10;x<=10;x++){
      if(x*x+y*y>100)continue
      const i=pixel(source,id,x/100,y/100,true)
      if(i==null||seen.has(i))continue
      seen.add(i)
      if((x+y)&1)odd.push(lab(source.pixels.data.subarray(i,i+3))[0])
    }
    if(id===1){nose=seen.size;continue}
    coverage[id]=[seen.size-odd.length,odd.length]
    odd.sort((a,b)=>a-b)
    oddL[id]=odd.length?(odd[odd.length>>1]+odd[(odd.length-1)>>1])/2:null
  }
  return qualify(coverage,oddL,nose,c.closeUp&&c.face.band==='front')
}
