import {facePlacement} from '../reference-data.js'

export const transientKey='matchImage'

// A Reference-board-shaped pair for a dropped photo. Its entry lives only
// here; it is never written to state.attachments, so nothing is persisted.
export function headlessPair(image,angle,face,{height=1.8}={}){
  const item=Object.freeze({name:'Dropped photo',...(face?facePlacement():{height,x:0,y:0,flip:false})})
  return {angle,key:transientKey+angle,transient:true,item:()=>item,layer:{querySelector:()=>image},matches:null}
}
