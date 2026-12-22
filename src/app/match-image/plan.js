import {regionKeys} from './classify.js'
import {MOUTH_LIMIT} from './expression.js'

// Joint angles each visible region may change, per body engine. Momentum
// keys are its pose control ids (see momentumPoseControls).
export const regionJoints={
  epic:{
    head:['head'],
    torso:['pelvis','spine_01','spine_02','spine_03','spine_04','spine_05','neck_01','neck_02'],
    arms:['upperarm_l','upperarm_r','lowerarm_l','lowerarm_r','hand_l','hand_r'],
    legs:['thigh_l','thigh_r','calf_l','calf_r'],
    feet:['foot_l','foot_r']
  },
  momentum:{head:[],torso:['7','9','11'],arms:['34','35','36','44','45','46'],legs:['51','52','53','60','61','62'],feet:[]}
}
const names={head:'Head',torso:'Torso',arms:'Arms',legs:'Legs',feet:'Feet'}

// Regions → steps (in order) and the state paths they may change.
// Order: body/pose; then, for a close-up face: expression (so the shape fit
// compares like with like), face shape, appearance, hair colour.
// Head joint axes on the Epic rig (probed): 0 = yaw (+ turns the nose to the
// subject's left), 1 = roll (+ lowers the subject's left eye: the eye line
// turns by -angle), 2 = pitch. Photo yaw < 0 means the nose points to image
// left, i.e. the subject's right. Below the dead band it is detector noise.
// What the hair step may write: colour and, exactly as the Hair panel's
// applyStyle does, a cut (look.hair/groom/showHair/head/shade) with its wig
// as the project's groom attachment (set for a library pack, removed for a
// built-in cut). No other attachment: face references stay untouched.
// Blocked for every other step, even where 'look' is allowed.
export const hairPaths=['look.hairColor','look.hair','look.groom','look.showHair','look.head','look.shade','attachments.groom']
export const HEAD_DEADBAND=2,HEAD_LIMIT=30
export function headPose(face){
  const clamp=v=>Math.max(-HEAD_LIMIT,Math.min(HEAD_LIMIT,v))
  const yaw=Math.abs(face.yaw)>=HEAD_DEADBAND?clamp(face.yaw):0
  const roll=face.roll!=null&&Math.abs(face.roll)>=HEAD_DEADBAND?clamp(-face.roll):0
  return yaw||roll?{yaw:+yaw.toFixed(1),roll:+roll.toFixed(1)}:null
}

export function planMatch(classified,{locked=false,fixed=false,engine='epic'}={}){
  const {regions,view,face,closeUp,hairView}=classified
  const steps=[],allowed=new Set(),denied=new Set(hairPaths),notes=[]
  const applied=Object.keys(regions).filter(k=>regions[k].status==='apply')
  // Arms fitted one by one (classify.js partialArms) are not 'skipped';
  // only with a torso to fit them against, and on the Epic rig (named joints).
  const partial=engine==='epic'&&regions.torso?.status==='apply'?classified.arms:null
  for(const k of Object.keys(regions))if(regions[k].status==='skipped'&&!(k==='arms'&&partial))notes.push(names[k]+' skipped (low confidence)')
  const visibleJoints=new Set(applied.flatMap(k=>regionKeys[k]))
  for(const keys of Object.values(partial??{}))for(const k of keys)visibleJoints.add(k)
  const has=k=>applied.includes(k)
  let identityLocked=false
  // A head-and-shoulders photo has no torso length but still shows the arms.
  if(view&&(has('torso')||view.upper)){
    if(view.angle==='ambiguous')notes.push('Body skipped (view unclear)')
    else{
      const shape=has('legs')
      const body=shape&&!fixed&&!locked
      if(shape&&!body)identityLocked=true
      steps.push({region:'body',face:false,angle:view.angle,scope:body?'both':'pose'})
      const joints=regionJoints[engine==='epic'?'epic':'momentum']
      for(const k of applied)for(const j of joints[k])allowed.add('angles.'+j)
      // A partly visible arm: the upper arm with its elbow, the forearm and
      // wrist turn with its wrist. The hidden arm stays as it was.
      for(const [side,keys] of Object.entries(partial??{})){
        allowed.add('angles.upperarm_'+side)
        if(keys.length>1)allowed.add('angles.lowerarm_'+side).add('angles.hand_'+side)
      }
      if(partial)notes.push('Arms partly visible · fitted '+Object.entries(partial).map(([side,keys])=>
        (side==='l'?'left ':'right ')+(keys.length>1?'arm':'upper arm')).join(' and '))
      // A standard stance replaces every limb at once.
      if(['torso','arms','legs'].every(has))allowed.add('pose')
      if(body)for(const p of ['targets','fitTargets','detail'])allowed.add(p)
    }
  }
  if(face){
    if(!closeUp)notes.push('Face shape skipped (needs a close-up)')
    else{
      // Head turn and tilt as pose (not shape). Pitch is not used: the
      // matrix reads about +11 deg on level faces (Mona Lisa 11.4).
      // A profile is fitted as a side camera on a straight head: no pose.
      const head=face.band==='profile'?null:headPose(face)
      if(engine==='epic'&&head){
        steps.push({region:'head',angles:head})
        allowed.add('angles.head')
      }
      const expression=face.expression??{}
      if(engine==='epic'&&Object.keys(expression).length){
        steps.push({region:'expression',values:expression})
        allowed.add('head.expression').add('head.rawExpression')
      }
      if(face.band==='three-quarter')notes.push('Face shape skipped (turned '+Math.round(Math.abs(face.yaw))+'°)')
      else if(locked)identityLocked=true
      else{
        steps.push({region:'face',face:true,angle:face.band==='front'?'Front':face.side,scope:'face',mouthAware:true})
        allowed.add('head').add('angles.head')
        if((face.mouth??0)>=MOUTH_LIMIT)notes.push('Lips and chin not fitted (expression)')
      }
      // Colour sampling projects the model onto a frontal photo.
      if(engine==='epic'&&face.band==='front'){
        const mode=locked?'skin':'all'
        steps.push({region:'appearance',mode})
        allowed.add('look')
        if(mode==='all')allowed.add('head')
        // Mouth width on a render with the matched look (mouth.js).
        if(!locked)steps.push({region:'mouth'})
        // Nose shape on renders with the matched look (nose/step.js); optional, skips without its models.
        if(!locked)steps.push({region:'nose'})
      }
      steps.push({region:'hair'})
      for(const k of hairPaths){allowed.add(k);denied.delete(k)}
    }
  }
  // No face: the hair the segmenter reads on a side-on or turned-away head
  // (classify.js reads that head only when no face was accepted). Colour and
  // cut only; the face is not fitted.
  if(hairView){
    steps.push({region:'hair',view:hairView.angle,side:hairView.side})
    for(const k of hairPaths){allowed.add(k);denied.delete(k)}
    notes.push(hairView.angle==='Back'?'Face not visible · turned away':'Face shape skipped · side-on head')
  }
  if(identityLocked)notes.push('Identity locked')
  if(!steps.length&&classified.faceHidden)notes.push('No face found · the head is side-on or turned away')
  if(!steps.length&&!notes.length)notes.push('Nothing to fit · show the torso or a close-up face')
  return {steps,allowedPaths:[...allowed],deniedPaths:[...denied],visibleJoints,notes}
}
