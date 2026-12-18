// Deterministic HDRI selection and train/held-out split (pure; see hdri.mjs).

// FNV-1a 32-bit hash of a string.
export function hashName(s){
  let h=0x811c9dc5
  for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,0x01000193)>>>0}
  return h
}

// Quotas per primary category, in the order assets are claimed: an asset
// counts toward the first listed category it carries. 'pure skies' assets
// are skipped (nothing to stand a head in front of).
export const quotas=[['studio',40],['indoor',180],['urban',110],['nature',70]]

// assets: the Poly Haven /assets?t=hdris object (id -> {categories}).
// Returns [{id, split}] sorted by id; split is 'heldout' when the name hash
// is 0 mod 10, otherwise 'train'.
export function selectHdris(assets,{quota=quotas}={}){
  const ids=Object.keys(assets).sort((a,b)=>hashName(a)-hashName(b)||(a<b?-1:1))
  const used=new Set(),out=[]
  for(const [cat,n] of quota){
    let k=0
    for(const id of ids){
      if(k>=n)break
      const c=assets[id].categories||[]
      if(used.has(id)||c.includes('pure skies')||!c.includes(cat))continue
      used.add(id);k++
      out.push({id,split:hashName(id)%10===0?'heldout':'train'})
    }
  }
  return out.sort((a,b)=>a.id<b.id?-1:1)
}
