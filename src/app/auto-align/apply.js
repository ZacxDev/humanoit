// Commit a computed alignment onto a project state. Pure: it writes only
// the fields each changed fit owns, plus reference placements. The
// Reference board and the viewport photo match share this one path.
export function applyAlign(s,{state,placements=[],changed=[],local=false}){
  for(const [key,placement] of placements)Object.assign(s.attachments[key],placement)
  for(const {mode,pitch} of changed){
    if(mode==='face'){
      s.head=state.head
      if(pitch!=null)s.angles=state.angles
    }
    if(mode==='body'){s.targets=state.targets;if(state.fitTargets)s.fitTargets=state.fitTargets}
    if(mode==='glutes'||mode==='profile')s.detail=state.detail
    if(mode==='neck'){s.angles=state.angles;s.detail=state.detail}
    if(mode==='pose'||local){s.pose=state.pose;s.angles=state.angles}
  }
  return s
}

export const fitLabels={profile:'Contours',glutes:'Glutes',neck:'Neck & shoulders',pose:'Pose',body:'Body',face:'Face',hands:'Wrists',feet:'Ankles'}
