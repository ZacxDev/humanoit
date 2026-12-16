// Commit a computed appearance fit (the former inline solveAppearance edit).
// Pure: head for cheeks/brows/light, look for skin/brows/light.
export function applyAppearance(s,{state,info}){
  if(info.cheeks?.changed||info.brows?.changed||info.light?.changed)s.head=state.head
  if(info.skin?.changed||info.brows?.changed||info.light?.changed)s.look=state.look
  return s
}

export const appearanceModes=['skin','cheeks','brows','light','all']
