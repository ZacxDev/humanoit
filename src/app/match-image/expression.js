// MediaPipe face blendshapes (ARKit names) → head.expression ids
// (src/head/catalog.js `faces`). Pure. MediaPipe's Left/Right are the
// subject's own sides (verified on a real photo: a glance to image right read
// eyeLookOutLeft 0.88 + eyeLookInRight 0.88), as are the rig's L/R channels.
// lookX > 0 drives eyeLookRight (the character's right, rig.js), jawShift > 0
// drives jawLeft. Scores are used as activations directly: a first pass, not
// a per-channel calibration.

export const NOISE=.1          // ignore weaker activations
export const SMILE_SQUINT=.5   // squint explained per unit of smile
export const MOUTH_LIMIT=.4    // mouth activation at which mouth/jaw/chin landmarks are dropped

// A mirrored retry was detected on a flipped canvas, which swaps the
// subject's sides. Return blendshapes in the subject's own Left/Right.
export function blendshapesOf(face){
  const b=face?.blendshapes
  if(!b||!face.retry)return b??null
  const swap=k=>k.endsWith('Left')?k.slice(0,-4)+'Right':k.endsWith('Right')?k.slice(0,-5)+'Left':k
  return Object.fromEntries(Object.entries(b).map(([k,v])=>[swap(k),v]))
}

const avg=(b,...keys)=>keys.reduce((n,k)=>n+(b[k]??0),0)/keys.length
const table={
  browInner:b=>b.browInnerUp??0,
  browOuter:b=>avg(b,'browOuterUpLeft','browOuterUpRight'),
  browDown:b=>avg(b,'browDownLeft','browDownRight'),
  blinkL:b=>b.eyeBlinkLeft??0,
  blinkR:b=>b.eyeBlinkRight??0,
  widen:b=>avg(b,'eyeWideLeft','eyeWideRight'),
  // A smile pushes the lower lids up, which MediaPipe also reads as eye
  // squint; the rig's smile already raises the cheeks (eyeCheekRaise), so
  // only squint beyond SMILE_SQUINT of the smile is applied.
  squint:b=>avg(b,'eyeSquintLeft','eyeSquintRight')-SMILE_SQUINT*avg(b,'mouthSmileLeft','mouthSmileRight'),
  cheekRaise:b=>avg(b,'cheekSquintLeft','cheekSquintRight'),
  lookX:b=>avg(b,'eyeLookInLeft','eyeLookOutRight')-avg(b,'eyeLookOutLeft','eyeLookInRight'),
  lookY:b=>avg(b,'eyeLookUpLeft','eyeLookUpRight')-avg(b,'eyeLookDownLeft','eyeLookDownRight'),
  wrinkle:b=>avg(b,'noseSneerLeft','noseSneerRight'),
  smile:b=>avg(b,'mouthSmileLeft','mouthSmileRight'),
  frown:b=>avg(b,'mouthFrownLeft','mouthFrownRight'),
  purse:b=>b.mouthPucker??0,
  funnel:b=>b.mouthFunnel??0,
  stretch:b=>avg(b,'mouthStretchLeft','mouthStretchRight'),
  upperLip:b=>avg(b,'mouthUpperUpLeft','mouthUpperUpRight'),
  lowerLip:b=>avg(b,'mouthLowerDownLeft','mouthLowerDownRight'),
  puff:b=>b.cheekPuff??0,
  jawOpen:b=>b.jawOpen??0,
  jawShift:b=>(b.jawLeft??0)-(b.jawRight??0),
  jawFwd:b=>b.jawForward??0
}
const signed=new Set(['lookX','lookY','jawShift'])

export function expressionFromBlendshapes(b){
  if(!b)return null
  const out={}
  for(const [id,read] of Object.entries(table)){
    const v=Math.max(signed.has(id)?-1:0,Math.min(1,read(b)))
    if(!Number.isFinite(v)||Math.abs(v)<NOISE)continue
    out[id]=+v.toFixed(2)
  }
  return out
}

// Apply like a Face-panel expression preset: replace the expression and
// clear raw rig overrides.
export function applyExpression(s,values){
  s.head.expression={...values}
  s.head.rawExpression={}
  return s
}

// How strongly the mouth is posed: an open jaw, a smile, raised or lowered
// lips, stretched or rounded lips. Such a pose moves the lips, chin and jaw
// contour, which a neutral-shape fit would otherwise read as anatomy.
export function mouthActivation(b){
  if(!b)return 0
  return +Math.max(b.jawOpen??0,avg(b,'mouthSmileLeft','mouthSmileRight'),avg(b,'mouthUpperUpLeft','mouthUpperUpRight'),
    avg(b,'mouthLowerDownLeft','mouthLowerDownRight'),avg(b,'mouthStretchLeft','mouthStretchRight'),
    avg(b,'mouthFrownLeft','mouthFrownRight'),b.mouthFunnel??0,b.mouthPucker??0).toFixed(4)
}

// Weight for mouth/jaw/chin evidence in a shape fit: 1 at rest, falling
// linearly to 0 at MOUTH_LIMIT and beyond.
export const mouthWeight=b=>+Math.max(0,1-mouthActivation(b)/MOUTH_LIMIT).toFixed(4)

// MediaPipe face-mesh indices whose position follows the mouth pose: lip
// corners, lip midline, chin, the lower jaw beside the chin, and the nostril
// wings (129, 358). The detector places the wings from the expression more
// than from the nose: on renders of the rig, a smile moves its wing span
// about 1.5x as much as the rig's own wing vertices move, while the Nose
// width and wing sliders move it only 0.1-0.16x as much. On a smiling photo
// the shape fit then widened the nose to match a smile.
export const mouthIndices=new Set([61,291,0,13,14,17,175,152,136,365,148,377,129,358])
// Outline regions that follow the mouth pose (front outlines are all 'jaw').
export const mouthRegions=['mouth','jaw','chin','under']
