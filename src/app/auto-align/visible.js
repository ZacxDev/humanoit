// Pose landmark keys a fit may use. Without a filter every detected mark
// counts, as on the Reference board. A photo match passes only the keys of
// the regions it classified as visible, so a hidden limb is never moved.
export function observedKeys(views,visibleJoints){
  const keys=views.flatMap(v=>v.marks.map(m=>m.key))
  return new Set(visibleJoints?keys.filter(k=>visibleJoints.has(k)):keys)
}

// Shoulders, elbows, wrists, hips, knees and ankles. A standard stance or
// a pelvic counter-rotation moves all of them at once.
export const limbKeys=[11,12,13,14,15,16,23,24,25,26,27,28]
export const coversLimbs=visibleJoints=>!visibleJoints||limbKeys.every(k=>visibleJoints.has(k))
