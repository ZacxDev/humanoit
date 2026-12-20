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

// 32-bit integer mix (murmur3 finaliser).
export function mix32(x){
  x=x>>>0
  x^=x>>>16;x=Math.imul(x,0x85ebca6b)>>>0
  x^=x>>>13;x=Math.imul(x,0xc2b2ae35)>>>0
  return (x^x>>>16)>>>0
}

// Environment (HDRI) index for a seed. Consecutive blocks of `block` seeds
// share one environment, so a generator page loads each HDRI once per block;
// the block's index is hashed so neighbouring blocks differ.
export const envIndex=(seed,count,block=8)=>mix32(Math.floor(seed/block)+0x3c6ef372)%count

export const lightModes=['rig','mixed','env']

// Photographic realism draws for a sample, from their own random stream so
// the P0 spec fields (sliders, expression, camera, look) are unchanged.
//  envs: number of HDRIs in this split; gestures: number of hand gestures.
//  light: 'rig' = studio rig over a dim HDRI, 'env' = the HDRI lights the
//    face (rig nearly off), 'mixed' between. envLevel is the HDRI's target
//    mean radiance after normalisation; rigGain scales every rig light.
//  ev: exposure offset (stops) around face metering, triangular in [-1, 1].
//  camera: white-balance strength toward the HDRI's neutral, per-channel
//    gain jitter, saturation, vignette, blur sigma (px), sensor noise and
//    JPEG quality, all applied at write time.
//  hand: with probability handRate a gesture index plus per-channel jitter.
export function sampleRealism(seed,{envs,gestures,handRate=.1,block=8}){
  const r=rng(mix32(seed^0x5bd1e995))
  const mode=pick(r,lightModes)
  const level={rig:[.04,.15],mixed:[.12,.45],env:[.3,1.2]}[mode]
  const gain={rig:[.6,1.3],mixed:[.25,.7],env:[.02,.2]}[mode]
  const env={index:envIndex(seed,envs,block),yaw:+uniform(r,0,360).toFixed(1),level:+logUniform(r,...level).toFixed(4),
    blur:+(r()<.3?0:uniform(r,.02,.25)).toFixed(3)}
  const light={mode,rigGain:+logUniform(r,...gain).toFixed(4),ambient:{rig:100,mixed:50,env:15}[mode]}
  const ev=+(r()+r()-1).toFixed(3)
  const camera={wbStrength:+uniform(r,.3,.8).toFixed(3),wbJitter:[0,1,2].map(()=>+Math.exp(.05*(2*r()-1)).toFixed(4)),
    saturation:+uniform(r,.85,1.15).toFixed(3),vignette:+(r()<.6?uniform(r,.05,.4):0).toFixed(3),
    blur:+(r()<.4?uniform(r,.3,1.1):0).toFixed(3),
    noise:{shot:+logUniform(r,1e-4,4e-3).toFixed(6),read:+uniform(r,0,.004).toFixed(5),luma:+uniform(r,.3,.8).toFixed(3)},
    jpeg:Math.round(uniform(r,50,95))}
  let hand=null
  if(gestures&&r()<handRate)hand={gesture:Math.floor(r()*gestures),jitter:Array.from({length:10},()=>+uniform(r,-10,10).toFixed(1))}
  return {env,light,ev,camera,hand}
}

// P2e expression pairs: the expression of pair member 0 (neutral) or 1
// (smiling) for seed's sampled expression. Both keep the seed's gaze
// (lookX/lookY) and drop its preset; member 1 adds the smile preset scaled by
// c ~ U[0.5, 1.1] (own stream of the seed), each value capped at 1.
export function pairExpression(seed,member,expression,smile){
  const gaze={}
  for(const k of ['lookX','lookY'])if(expression[k]!==undefined)gaze[k]=expression[k]
  if(!member)return gaze
  const c=uniform(rng(mix32(seed^0x51ed2701)),.5,1.1)
  const out={}
  for(const [k,v] of Object.entries(smile))out[k]=+Math.min(1,v*c).toFixed(3)
  return {...out,...gaze}
}

// Arm offsets (degrees per joint, the state.angles shape) for a gesture:
// keys [[joint stem, axis], ...] on the gesture's side, base angles x, plus
// jitter, clamped to the limits the gestures were solved within.
export function handAngles(gesture,keys,limits,jitter=[]){
  const angles={}
  keys.forEach(([stem,axis],i)=>{
    const v=Math.min(limits[i][1],Math.max(limits[i][0],gesture.x[i]+(jitter[i]||0)))
    ;(angles[stem+'_'+gesture.side]??=[0,0,0])[axis]=v
  })
  return angles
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

// P3d lighting pairs: member 1's lighting and degradation for seed (member 0 is the seed's own P1 sample). A
// second P1 realism draw (seed-derived realismSeed, own stream), a P1-drawn look light mood / angle / elevation, and
// the camera degradation replaced by a point of lightingGrid (the P3c estimator's grid, estimator.py grid()); the hand
// occluder stays the seed's own (handSeed), so the pair's labels and visibility are identical.
export const lightingGrid=[0,.5,1].flatMap(b=>[55,75,92].flatMap(j=>[3e-4,2e-3].map(s=>[b,j,s])))
export function pairLighting(seed){
  const r=rng(mix32(seed^0x6c8e9cf5))
  const realismSeed=0x40000000+(mix32(seed^0x1b873593)%0x3fffffff)
  const look={light:pick(r,moods),lightAngle:+uniform(r,-70,70).toFixed(1),keyElevation:+uniform(r,-5,60).toFixed(1)}
  const [blur,jpeg,shot]=lightingGrid[Math.floor(r()*lightingGrid.length)]
  return {realismSeed,handSeed:seed,look,realism:{camera:{blur,jpeg,vignette:0,saturation:1,noise:{shot,read:.002,luma:.55}}}}
}

// A render that a degraded GPU context left blank still has valid labels: no visible skin label or no metered face
// luminance. Returns the reason, or null for a usable render (render().measure).
export function blankReason(measure){
  if(!(measure?.visibility?.[2]>0))return 'no visible label'
  if(!(measure.faceY>0))return 'no face luminance'
  return null
}
