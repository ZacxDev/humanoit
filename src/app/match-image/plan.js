import {regionKeys} from './classify.js'

// Joint angles each visible region may change, per body engine. Momentum
// keys are its pose control ids (see momentumPoseControls).
export const regionJoints={
  epic:{
    head:['head'],
    torso:['pelvis','spine_01','spine_02','spine_03','spine_04','spine_05','neck_01','neck_02'],
    arms:['upperarm_l','upperarm_r','lowerarm_l','lowerarm_r'],
    legs:['thigh_l','thigh_r','calf_l','calf_r'],
    feet:['foot_l','foot_r']
  },
  momentum:{head:[],torso:['7','9','11'],arms:['34','35','36','44','45','46'],legs:['51','52','53','60','61','62'],feet:[]}
}
const names={head:'Head',torso:'Torso',arms:'Arms',legs:'Legs',feet:'Feet'}

// Regions → fitter calls (in order) and the state paths they may change.
// Order: body/pose, then face shape on the result.
export function planMatch(classified,{locked=false,fixed=false,engine='epic'}={}){
  const {regions,view,face,closeUp}=classified
  const steps=[],allowed=new Set(),notes=[]
  const applied=Object.keys(regions).filter(k=>regions[k].status==='apply')
  for(const k of Object.keys(regions))if(regions[k].status==='skipped')notes.push(names[k]+' skipped (low confidence)')
  const visibleJoints=new Set(applied.flatMap(k=>regionKeys[k]))
  const has=k=>applied.includes(k)
  let identityLocked=false
  if(view&&has('torso')){
    if(view.angle==='ambiguous')notes.push('Body skipped (view unclear)')
    else{
      const shape=has('legs')
      const body=shape&&!fixed&&!locked
      if(shape&&!body)identityLocked=true
      steps.push({region:'body',face:false,angle:view.angle,scope:body?'both':'pose'})
      const joints=regionJoints[engine==='epic'?'epic':'momentum']
      for(const k of applied)for(const j of joints[k])allowed.add('angles.'+j)
      // A standard stance replaces every limb at once.
      if(['torso','arms','legs'].every(has))allowed.add('pose')
      if(body)for(const p of ['targets','fitTargets','detail'])allowed.add(p)
    }
  }
  if(face){
    if(!closeUp)notes.push('Face shape skipped (needs a close-up)')
    else if(face.band==='three-quarter')notes.push('Face shape skipped (turned '+Math.round(Math.abs(face.yaw))+'°)')
    else if(locked)identityLocked=true
    else{
      steps.push({region:'face',face:true,angle:face.band==='front'?'Front':face.side,scope:'face'})
      allowed.add('head')
      allowed.add('angles.head')
    }
  }
  if(identityLocked)notes.push('Identity locked')
  if(!steps.length&&!notes.length)notes.push('Nothing to fit · show the torso or a close-up face')
  return {steps,allowedPaths:[...allowed],visibleJoints,notes}
}
