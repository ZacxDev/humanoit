import {classify,MIN_FACE_PX} from '../../../src/app/match-image/classify.js'
import {SCAN_SIZE} from '../../../src/app/match-image/hair-draft.js'

// Reconstruct scanHair's rounded pixel frame for diagnostics only.
function scanGeometry({hair,face}={}){
  const p=face?.points
  if(!hair?.width||!hair.height||!p?.[33]||!p[263]||!p[1])return null
  const {width,height}=hair,k=Math.min(1,SCAN_SIZE/width,SCAN_SIZE/height)
  const sx=Math.round(width*k)*height/width,sy=Math.round(height*k)
  const dx=(p[33].x-p[263].x)*sx,dy=(p[33].y-p[263].y)*sy
  const span=Math.hypot(dx,dy)
  if(!span)return null
  return {eyePx:span,tilt:Math.abs(dy)/span,nose:Math.abs(p[1].x-(p[33].x+p[263].x)/2)*sx/span}
}

// Same success test as the paired review. A successful library fallback can
// hide the draft error. Also report why the planner omitted an entire step.
export function hairStatus(run,found,asset,notice){
  const c=run?.classified??classify(found)
  const raw=found?.face
  const face=c.face??(raw&&classify({face:raw}).face)
  const scale=face?.height??null
  const facePx=scale!=null&&raw?.photo?.height&&!raw.crop?scale*raw.photo.height:null
  const faceStep=run?.steps?.find(x=>x.step.face)
  const faceFit=!!faceStep?.applied
  const hair=run?.steps?.find(x=>x.step.region==='hair')
  const h=hair?.applied
  const baseline=h?.path??(h?.style?'library':'unchanged')
  const eligible=!!(faceFit&&baseline==='draft'&&asset)
  const reasons=[]
  if(!run)reasons.push(notice||'No committed match')
  if(!faceFit){
    const why=c.faceRejected?'Face rejected by skin check':!face?'No face detected':
      raw?.crop?'Face detected only on pose crop':
      !c.closeUp&&facePx!=null&&facePx<MIN_FACE_PX?'Face below '+MIN_FACE_PX+' px':
      !c.closeUp?'No close-up':face.band==='three-quarter'?'Three-quarter face':
      faceStep?.skipped||'Face fit not applied'
    reasons.push(why)
  }
  if(!hair)reasons.push('No hair step')
  else if(h?.draftError)reasons.push('Draft rejected: '+h.draftError)
  else if(baseline!=='draft')reasons.push(h?.why||hair.skipped||'No procedural draft')
  else if(!asset)reasons.push('Draft asset not attached')
  if(baseline==='library')reasons.push('Library fallback')
  return {eligible,faceFit,baseline,reason:eligible?null:reasons.join(' · '),
    yaw:face?.yaw??null,roll:face?.roll??null,scale,facePx:facePx==null?null:+facePx.toFixed(2),
    crop:!!raw?.crop,scan:scanGeometry(found),notes:run?.plan?.notes??[]}
}
