// Commit a computed appearance fit (the former inline solveAppearance edit).
// Pure: head for cheeks/brows/light, look for skin/brows/light. The wizard's
// 'lighting' stage changes the look only, so it leaves the head alone.
export function applyAppearance(s,{state,info,mode}){
  if(info.cheeks?.changed||info.brows?.changed||mode!=='lighting'&&info.light?.changed)s.head=state.head
  if(info.skin?.changed||info.brows?.changed||info.light?.changed)s.look=state.look
  return s
}

export const appearanceModes=['skin','complexion','cheeks','brows','light','lighting','all']
