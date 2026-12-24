// The mouth poses the mouth picker (mouth-picker.js) offers, built from the
// expression the photo match detected. Only the channels that part the lips
// (OPENING) change; the smile and everything else is kept.
//
// The amounts are rig reachability-grid values (front renders of 7
// identities): upperLip .4 shows one row of upper teeth with the lower lip
// below it; jawOpen .3 with lowerLip .3 shows both rows and the cavity. The
// lip bite is the upper incisors resting on a full lower lip: the rig's
// lower-lip bite channels (mouthLowerLipBiteL/R, which no Face-panel control
// drives) at full pressure with upperLip .5. An earlier roll-in + jawBack
// recipe rolled the lower lip away and showed a tall tooth band unlike real
// bites, so it is not used.
export const OPENING=['jawOpen','upperLip','lowerLip','stretch']
export const UPPER_LIP=.4,BITE_UPPER_LIP=.5,OPEN_JAW=.3,OPEN_LOWER_LIP=.3,REFINE_STEP=.15
export const BITE_RAW={mouthLowerLipBiteL:1,mouthLowerLipBiteR:1}
export const round=v=>+Math.max(0,Math.min(1,v)).toFixed(2)

const rest=expression=>Object.fromEntries(Object.entries(expression??{}).filter(([k])=>!OPENING.includes(k)))

// One canonical pose per family.
export function mouthPoses(expression={}){
  const e=expression??{},r=rest(e)
  return {
    closed:{name:'closed',expression:r,raw:{}},
    smile:{name:'upper',expression:{...r,upperLip:UPPER_LIP},raw:{}},
    open:{name:'open',expression:{...e,jawOpen:round(Math.max(e.jawOpen??0,OPEN_JAW)),lowerLip:round(Math.max(e.lowerLip??0,OPEN_LOWER_LIP))},raw:{}}
  }
}

// The lip-bite family, canonical first: lift -/+ one REFINE_STEP, one-sided
// pressure, and a half-pressure light bite one step below the bite lift.
export function biteCandidates(expression={}){
  const bite={name:'bite',expression:{...rest(expression),upperLip:BITE_UPPER_LIP},raw:{...BITE_RAW}}
  const lift=(name,d)=>({...bite,name,expression:{...bite.expression,upperLip:round(BITE_UPPER_LIP+d)}})
  const side=(name,l,r)=>({...bite,name,raw:{mouthLowerLipBiteL:l,mouthLowerLipBiteR:r}})
  return [bite,lift('bite-',-REFINE_STEP),lift('bite+',REFINE_STEP),side('biteL',1,0),side('biteR',0,1),
    {name:'biteLight',expression:{...bite.expression,upperLip:round(BITE_UPPER_LIP-REFINE_STEP)},raw:{mouthLowerLipBiteL:.5,mouthLowerLipBiteR:.5}}]
}

// Detector geometry a pose must not trade away: smile curvature (corner
// height over the inner-lip midpoint, in corner spans), eye opening and the
// corner span (both over the outer eye span).
export function mouthGeometry(points){
  if(![13,14,61,291,33,263,159,145,386,374,133,362].every(i=>points?.[i]))return null
  const p=i=>points[i],d=(a,b)=>Math.hypot(p(a).x-p(b).x,p(a).y-p(b).y)
  const span=d(61,291),eyes=d(33,263)
  if(!(span>0&&eyes>0))return null
  const curve=((p(61).y+p(291).y)/2-(p(13).y+p(14).y)/2)/span
  const eye=(d(159,145)/d(33,133)+d(386,374)/d(263,362))/2
  return {curve:+curve.toFixed(4),eye:+eye.toFixed(4),span:+(span/eyes).toFixed(4)}
}

// How much further a render's smile curvature and eye opening are from the
// photo's than the reference render's (the matched mouth) are; eye error over
// the photo's eye opening. Only increases count. Null without geometry.
export function geometryDrift(photo,read,base){
  if(!read||!base)return null
  const ref=photo?.eye>0?photo:base
  const worse=k=>Math.max(0,Math.abs(read[k]-ref[k])-Math.abs(base[k]-ref[k]))
  return worse('curve')+worse('eye')/ref.eye
}

// The rig uses anatomical L/R. No global upperLip: that would lift both
// corners. The seven-head sweep uses the same local channels on either side.
export function sideCandidates(expression,side){
  return [[1,.35],[1,.5],[1,.65],[.85,.65],[.75,.8]].map(([pressure,lift])=>({
    expression:rest(expression),raw:{['mouthLowerLipBite'+side]:pressure,['mouthUpperLipRaise'+side]:lift}
  }))
}

// Local roll after contact and width are established. Stronger roll than
// .75 took the opposite lip below the fullness floor on two stock poses.
export function tuckCandidates(pose,side){
  const roll='mouthLowerLipRollIn'+side
  if(pose.raw[roll]!=null||pose.raw['CTRL_expressions.'+roll]!=null)return []
  return [[.75,.65],[.5,.65],[.5,.45]].map(([amount,lift])=>({
    ...pose,raw:{...pose.raw,['mouthLowerLipBite'+side]:1,['mouthUpperLipRaise'+side]:lift,[roll]:amount}
  }))
}
