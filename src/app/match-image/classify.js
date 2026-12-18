import {blendshapesOf,expressionFromBlendshapes,mouthActivation} from './expression.js'
import {faceSkinShare,headView,FACE_SKIN_MIN} from './views.js'

// Deterministic photo classification from MediaPipe landmarks. Pure: no DOM,
// no three. Input points use detect()'s frame: x and y in image heights about
// the centre, y up, `confidence` = min(visibility, presence), 0 at the edge.

export const VISIBLE=.5          // a landmark counts as seen
export const APPLY=.6            // a region is fitted
export const SKIP=.35            // below APPLY: reported as a low-confidence skip; below SKIP: absent
// Forehead-to-chin span, in pixels of the detected photo, below which the
// face fits do not run. Origin: the face landmark model reads a 256 px crop
// (face_landmarks_detector.tflite input in face.task); below half that the
// face is upsampled more than 2x. A resolution floor, not tuned on the eval:
// its nearest faces are 107 px (full-length) and 187 px (waist-up).
export const MIN_FACE_PX=128
export const FRONT_YAW=20        // degrees
export const PROFILE_YAW=55      // degrees
export const SIDE_WIDTH=.35      // |shoulder width / torso length|
export const FRONT_NOSE=.6

const range=(a,b)=>Array.from({length:b-a+1},(_,i)=>a+i)
export const regionKeys={
  head:range(0,10),
  torso:[11,12,23,24],
  arms:range(13,16),
  legs:range(23,28),
  feet:range(27,32)
}

function status(confidence){
  return confidence>=APPLY?'apply':confidence>=SKIP?'skipped':'absent'
}

// Mean confidence of the visible members times the visible fraction.
function region(points,keys,minimum=1){
  const seen=keys.filter(k=>(points?.[k]?.confidence??0)>=VISIBLE)
  const confidence=!points||seen.length<minimum?0:
    seen.reduce((n,k)=>n+points[k].confidence,0)/seen.length*seen.length/keys.length
  return {confidence:+confidence.toFixed(3),status:status(confidence)}
}

// Head yaw in degrees. Negative: the nose points to image left, i.e. the
// subject's left side faces the camera.
// Primary: MediaPipe's facial transformation matrix (column-major 4x4),
// yaw = atan2(R02, R22). A mirrored retry detected on a flipped canvas, so its
// sign is reversed. Fallback without a matrix: the nose tip against the
// lateral face edges (234, 454), atan(offset / half-width). Measured on real
// photos the fallback reads high: the Mona Lisa crop gives 23.4° against the
// matrix's 14.5°, David 49.8° against 46.2°.
export function faceYaw(face){
  const m=face?.matrix
  if(m?.length===16){
    const yaw=Math.atan2(m[8],m[10])*180/Math.PI*(face.retry?-1:1)
    return +yaw.toFixed(1)
  }
  const points=face?.points??[]
  const nose=points[1],a=points[234],b=points[454]
  if(!nose||!a||!b)return null
  const mid=(a.x+b.x)/2,half=Math.abs(b.x-a.x)/2
  const yaw=Math.atan2(nose.x-mid,Math.max(half,1e-6))*180/Math.PI
  return +yaw.toFixed(1)
}

// Head roll in degrees: the image angle of the eye line from the subject's
// right eye (33) to the left (263), y up. From the matrix (atan2(R10,R00);
// measured equal to the eye line within 1.5-2.3 deg on real photos), sign
// reversed for a mirrored retry; the eye line itself without a matrix.
export function faceRoll(face){
  const m=face?.matrix
  if(m?.length===16)return +(Math.atan2(m[1],m[0])*180/Math.PI*(face.retry?-1:1)).toFixed(1)
  const a=face?.points?.[33],b=face?.points?.[263]
  return a&&b?+(Math.atan2(b.y-a.y,b.x-a.x)*180/Math.PI).toFixed(1):null
}

function faceInfo(face){
  const points=face?.points
  if(!points?.length)return null
  const seen=points.filter(p=>p.confidence>0).length/points.length
  const yaw=faceYaw(face)
  if(yaw==null)return null
  const turn=Math.abs(yaw)
  const band=turn<FRONT_YAW?'front':turn>PROFILE_YAW?'profile':'three-quarter'
  const height=Math.abs(points[10].y-points[152].y)
  const shapes=blendshapesOf(face)
  return {yaw,roll:faceRoll(face),band,side:band==='profile'?(yaw<0?'Left':'Right'):null,height:+height.toFixed(3),confidence:+seen.toFixed(3),
    expression:expressionFromBlendshapes(shapes),mouth:mouthActivation(shapes)}
}

// One arm can be fitted while the other is hidden. The arms region scores
// all four elbow and wrist points together, so one hidden wrist (or one
// arm behind the body) drops it below APPLY and NEITHER arm was fitted: both
// kept the default T-stance (12 of 56 body rows of the eval set, 2026-12-17).
// When the region does not apply, each arm's joints still count one by one
// down the chain, each at the region's own APPLY level: the elbow when it and
// its shoulder do, then the wrist when it does too. Keys per subject side.
export function partialArms(points,arms){
  if(!points||arms.status==='apply')return null
  const ok=k=>(points[k]?.confidence??0)>=APPLY
  const out={}
  for(const [i,side] of ['l','r'].entries()){
    const keys=ok(11+i)&&ok(13+i)?[13+i,...ok(15+i)?[15+i]:[]]:[]
    if(keys.length)out[side]=keys
  }
  return Object.keys(out).length?out:null
}

const mean=ps=>({x:ps.reduce((n,p)=>n+p.x,0)/ps.length,y:ps.reduce((n,p)=>n+p.y,0)/ps.length})

// Pose often mirrors a back view as a front one, so the shoulder order is
// trusted only when the face evidence agrees with it. The face detector is
// that evidence; the pose model's nose/eye visibility is not: on a real back
// view (back-8 fixture) it reported nose 0.993 and eyes 0.994.
// Evidence is combined rather than read off one cutoff:
// - Side needs narrow shoulders AND a face that does not contradict them: no
//   face, or a profile one. A front or three-quarter face means a turned
//   body, not a side view (eval row blondefull: shoulders 0.334, face 30°).
// - A missing face where the pose sees the head is evidence too: detectPhoto
//   then also searched a crop around the pose head (detectHead runs when the
//   pose nose is >= VISIBLE), where a face turned to the lens is found. So
//   front-ordered shoulders without any face read as a mirrored Back, at the
//   lower confidence (eval row ponytail, a seated back view).
function bodyView(points,{torso,arms},face){
  if(!points)return null
  const vis=k=>points[k].confidence>=VISIBLE
  const back=width=>!face&&(width<0||width>0&&vis(0))
  // Head-and-shoulders photo: both shoulders and the arms, no hips. There is
  // no torso length to normalise the shoulder width, so no Side call; Front
  // needs a near-frontal face hit, Back needs no face at all.
  if(torso.status!=='apply'){
    if(arms.status!=='apply'||!vis(11)||!vis(12))return null
    const width=points[11].x-points[12].x
    if(width>0&&face&&face.band==='front')return {angle:'Front',confidence:.75,width:null,upper:true}
    if(back(width))return {angle:'Back',confidence:.75,width:null,upper:true}
    return {angle:'ambiguous',confidence:.5,width:null,upper:true}
  }
  if(!vis(11)||!vis(12))return {angle:'ambiguous',confidence:.5,width:null}
  const hips=[23,24].filter(vis).map(k=>points[k])
  const shoulder=mean([points[11],points[12]]),hip=hips.length?mean(hips):null
  const length=hip?Math.hypot(shoulder.x-hip.x,shoulder.y-hip.y):0
  if(!(length>0))return {angle:'ambiguous',confidence:.5,width:null}
  const width=+((points[11].x-points[12].x)/length).toFixed(3)
  if(Math.abs(width)<SIDE_WIDTH&&(!face||face.band==='profile'))return {angle:'Side',confidence:.9,width}
  if(width>0&&!!face&&points[0].confidence>=FRONT_NOSE)return {angle:'Front',confidence:.9,width}
  if(back(width))return {angle:'Back',confidence:width<0?.9:.75,width}
  return {angle:'ambiguous',confidence:.5,width}
}

// Hair read from the head the segmenter sees, when no face was accepted:
// - a head without face skin, on a body the pose reads as Back;
// - a head showing face skin, on a body that is not read as Back: side-on;
// - a head without face skin on a body read Side (a backlit silhouette).
// The body's side call wins over the head's; a side-on head on a Back body
// is a contradiction and gets nothing.
function viewOfHair(head,view){
  if(!head?.view)return null
  const body=view?.angle
  if(head.view==='back'&&body==='Back')return {angle:'Back',side:null}
  if(head.view==='profile'&&body!=='Back')return {angle:'Side',side:head.side}
  if(head.view==='back'&&body==='Side')return {angle:'Side',side:null}
  return null
}

export function classify({pose,face,segment}={}){
  const points=pose?.points?.length===33?pose.points:null
  let facing=faceInfo(face),faceRejected=null
  // A face holding (almost) no face skin is not a face (views.js FACE_SKIN_MIN).
  if(facing&&segment?.data){
    const share=faceSkinShare(segment,face.points)
    if(share!=null&&share<FACE_SKIN_MIN){faceRejected={skin:+share.toFixed(3)};facing=null}
  }
  const regions={
    head:region(points,regionKeys.head),
    torso:region(points,regionKeys.torso,3),
    arms:region(points,regionKeys.arms),
    legs:region(points,regionKeys.legs),
    feet:region(points,regionKeys.feet)
  }
  if(facing&&facing.confidence>regions.head.confidence)
    regions.head={confidence:facing.confidence,status:status(facing.confidence)}
  // The face fits run whenever the face detector resolved the face on the
  // whole photo. A face found only on the pose-head crop (detectHead sets
  // `crop`) was too small for it, as in a full-length photo; beside a body
  // (pose points) the face must also span MIN_FACE_PX. Without a pose the
  // face is all there is to fit, at any size. No cutoff in image heights: a
  // face can be a close-up AND the subject of an upper-body fit.
  const pixels=face?.photo?.height?facing?.height*face.photo.height:null
  const closeUp=!!facing&&!face.crop&&!(points&&pixels!=null&&pixels<MIN_FACE_PX)
  const view=bodyView(points,regions,facing)
  // What the segmenter's head shows, read only when no face was accepted.
  const head=!facing&&segment?.data?headView(segment):null
  const hairView=viewOfHair(head,view)
  // A side-on head is a person even when neither landmark model found one.
  const person=!!facing||Object.values(regions).some(r=>r.status!=='absent')||head?.view==='profile'
  // The pose sees the head but no face was found, not even on the head crop.
  const faceHidden=!facing&&!!points&&points[0].confidence>=VISIBLE
  return {person,regions,closeUp,face:facing,view,faceHidden,head,hairView,faceRejected,arms:partialArms(points,regions.arms)}
}
