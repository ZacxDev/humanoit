import {facePlacement} from '../reference-data.js'

export const transientKey='matchImage'
// The Reference board's front-face slot. Appearance readers (cheeks.js,
// fit-brows.js, portrait-sampler.js) look the registration up there.
export const faceSlot='faceReferenceFront'

// A detached working state whose front-face slot holds the dropped photo's
// own registration. Only for running the appearance fit: its attachments are
// never committed (applyAppearance copies head and look only, and the merge
// guard allows no attachments path).
export function withPhotoReference(state,pair){
  return {...state,attachments:{...state.attachments,[faceSlot]:{...pair.item()}}}
}

// A Reference-board-shaped pair for a dropped photo. Its entry lives only
// here; it is never written to state.attachments, so nothing is persisted.
// `placement` carries a registration found by an earlier fit in the same
// run (the appearance fit projects the model through it).
export function headlessPair(image,angle,face,{height=1.8,placement}={}){
  const item=Object.freeze({name:'Dropped photo',...(face?facePlacement():{height,x:0,y:0,flip:false}),...placement})
  return {angle,key:transientKey+angle,transient:true,item:()=>item,layer:{querySelector:()=>image},matches:null}
}
