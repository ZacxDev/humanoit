const container=v=>v!==null&&typeof v==='object'

// Leaf paths that differ between two project states ('angles.thigh_l.0').
// An added, removed or retyped key is reported at that key.
export function diffPaths(a,b,prefix=''){
  if(Object.is(a,b))return []
  if(!container(a)||!container(b)||Array.isArray(a)!==Array.isArray(b)||ArrayBuffer.isView(a)!==ArrayBuffer.isView(b))
    return [prefix||'(root)']
  const out=[]
  for(const key of new Set([...Object.keys(a),...Object.keys(b)])){
    const path=prefix?prefix+'.'+key:key
    if(!(key in a)||!(key in b))out.push(path)
    else out.push(...diffPaths(a[key],b[key],path))
  }
  return out
}

export const allowedPath=(path,allowed)=>allowed.some(p=>path===p||path.startsWith(p+'.'))

// Every change must fall under a path the plan allowed for the visible
// regions, and under none it denied (a narrower carve-out of an allowed one).
export function outsidePaths(base,next,allowed,denied=[]){
  return diffPaths(base,next).filter(p=>!allowedPath(p,allowed)||allowedPath(p,denied))
}
