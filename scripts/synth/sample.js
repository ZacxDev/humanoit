// Random synthetic-sample specs. Pure: the slider list and expression presets
// are passed in, so this runs in the generator page and in Node.

// mulberry32: small, fast, seedable.
export function rng(seed){
  let a=seed>>>0
  return ()=>{
    a=(a+0x6D2B79F5)>>>0
    let t=a
    t=Math.imul(t^t>>>15,t|1)
    t^=t+Math.imul(t^t>>>7,t|61)
    return ((t^t>>>14)>>>0)/4294967296
  }
}
const uniform=(r,lo,hi)=>lo+(hi-lo)*r()
const pick=(r,list)=>list[Math.floor(r()*list.length)]
// Log-uniform: equal probability per octave (camera distance, focal length).
const logUniform=(r,lo,hi)=>Math.exp(uniform(r,Math.log(lo),Math.log(hi)))

export const noseRegions=new Set(['Nose'])
export const moods=['nocturne','daylight','sand','graphite','softbox']
export const hairs=['none','bun','crop']

// params: sliders(head) from src/precision/solve/parameters.js (key, region,
// lo, hi, shape, side). Nose sliders always take a uniform value over their
// full limits. Every other slider is moved with probability `others`, by a
// uniform value over its limits scaled by `spread`, so the network sees
// varied faces around each nose without the nose correlating with them.
export function sampleSpec(seed,{params,presets,others=.6,spread=.7}={}){
  const r=rng(seed)
  const sliders={}
  for(const p of params){
    const id=p.key+(p.side?':'+p.side:'')
    if(noseRegions.has(p.region))sliders[id]=Math.round(uniform(r,p.lo,p.hi))
    else if(r()<others)sliders[id]=Math.round(uniform(r,p.lo*spread,p.hi*spread))
  }
  // Expression: neutral a third of the time, otherwise a scaled preset plus
  // gaze and blink jitter.
  const expression={}
  if(r()>1/3){
    const key=pick(r,Object.keys(presets).filter(k=>k!=='neutral'))
    const scale=uniform(r,.3,1.1)
    for(const [k,v] of Object.entries(presets[key].values))expression[k]=+Math.min(1,v*scale).toFixed(3)
  }
  if(r()<.5)expression.lookX=+uniform(r,-.4,.4).toFixed(3)
  if(r()<.5)expression.lookY=+uniform(r,-.3,.3).toFixed(3)
  // Camera: physical distance and lens (35 mm equivalent on a 36 mm wide
  // sensor), orbit about the face centre, roll, where the face sits in the
  // full frame (aim, as fractions of the half field of view) and how much of
  // the square crop the face fills.
  const camera={distance:+logUniform(r,.3,2).toFixed(4),focal:+logUniform(r,24,85).toFixed(2),
    yaw:+uniform(r,-30,30).toFixed(2),pitch:+uniform(r,-15,15).toFixed(2),roll:+uniform(r,-8,8).toFixed(2),
    aimX:+uniform(r,-.6,.6).toFixed(3),aimY:+uniform(r,-.6,.6).toFixed(3),fill:+uniform(r,.55,.85).toFixed(3),
    jitterX:+uniform(r,-.06,.06).toFixed(3),jitterY:+uniform(r,-.06,.06).toFixed(3)}
  const tone=uniform(r,0,1)
  const look={light:pick(r,moods),lightAngle:+uniform(r,-70,70).toFixed(1),keyElevation:+uniform(r,-5,60).toFixed(1),
    exposure:+uniform(r,.75,1.3).toFixed(3),skinTone:+tone.toFixed(3),hair:pick(r,hairs),
    hairColor:pick(r,['#1b1512','#2e2019','#4f392c','#7a5638','#a8794b','#d2b17d','#7d7a78']),
    eyeColor:pick(r,['#3b2416','#845229','#5d7a3a','#4a6f8c','#7b8c95','#2a1a10']),
    background:[0,1,2].map(()=>Math.round(uniform(r,20,235)))}
  return {seed,sliders,expression,camera,look}
}

// Apply sampled slider values to a head settings object with each param's
// own setter, so the values land exactly where the fit writes them.
export function applySliders(head,params,sliders){
  const h={...head,values:{...head.values}}
  if(head.anatomy)h.anatomy=Object.fromEntries(Object.entries(head.anatomy).map(([s,v])=>[s,{...v}]))
  for(const p of params){
    const v=sliders[p.key+(p.side?':'+p.side:'')]
    if(v===undefined)continue
    // set(head, d) writes initial + d; params come from a neutral head, so
    // initial is 0 and d is the absolute value.
    p.set(h,v)
  }
  return h
}

// Skin tones from light to deep; skinTone in [0, 1] interpolates.
const tones=['#f3d3c3','#e7bbaa','#d9a68c','#c89173','#a86f52','#8a5639','#6b3f28','#4a2a1b']
export function skinHex(t){
  const f=Math.max(0,Math.min(1,t))*(tones.length-1),i=Math.min(tones.length-2,Math.floor(f)),k=f-i
  const a=parseInt(tones[i].slice(1),16),b=parseInt(tones[i+1].slice(1),16)
  const c=[16,8,0].map(s=>Math.round(((a>>s)&255)*(1-k)+((b>>s)&255)*k))
  return '#'+c.map(v=>v.toString(16).padStart(2,'0')).join('')
}
