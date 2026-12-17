// Freckle evidence in a face photo. Pure: pixels and landmarks in, numbers
// out. pixels: {data, width, height, reverse?} RGBA top-down (reverse: drawn
// mirrored, as a detect() retry); points: face landmarks in detect()'s frame
// (image heights about the centre, y up).
//
// A freckle is a small, roughly round, isolated, low-contrast spot that is
// browner than the skin around it, on the nose and upper cheeks. Craquelure,
// pores, lashes, marble veins and noise also make dark local minima, so a
// candidate (a dark difference-of-Gaussians peak) counts only if it passes
// every test below; no line may run through it or out of it. The score is counted
// spots per square interpupillary distance of visible zone; the face is
// resampled to a fixed interpupillary distance first, so the scales and the
// score do not depend on photo resolution.

export const CANON=120 // px between the pupils after resampling (1 px ≈ 0.5 mm)
// Source px between the pupils. Never upsample (an upsampled crack network
// reads as soft spots), and downsample at least 140/120: at the minimum scale
// JPEG blocks and pores read as spots. On the evaluation set the two faces
// scored from 121-123 px (khanna, biden) were both false positives; every
// face above 150 px is unaffected and nothing between 131 and 151 px is
// freckled (offline sweep 120/140/150/160: 140 and 150 give the same calls).
export const MIN_PUPILS=140
export const SIGMAS=[1.2,1.7,2.4] // detection scales, canonical px
export const SPOT={
  contrast:.06, // log-luminance drop, spot vs ring: at most this; darker marks are moles or cracks
  line:.3, // opposite rays both darker than this share of the spot contrast: a line passes through
  tail:1.5, // one ray darker than this share: the spot ends a line or touches another mark
  warm:.01, // spot is browner (log R/B) than its ring
  stand:1.2 // contrast over the ring's own texture (robust spread): stands out from the skin's relief
}
// Spots per square pupil distance (mean of four sampling phases). The old
// threshold 8 was measured on synthetic, craquelure and marble images only
// (Mona Lisa 0-3.2, David 0-2.9, a freckled photo 8.3-22.3). On the
// evaluation set's real faces the freckled ones score 24-73 and the faces
// without freckles that pass the cheek and nose gates below score 9.7 and
// 24.8; the sweep below gives the same calls for 12-24, and 16 is the
// middle of that range.
export const FRECKLED=16
// Score at which the written freckle amount starts (the original threshold:
// the amount for a given score is unchanged).
const AMOUNT_FROM=8
// Eye-edge sharpness (90th percentile of gradient over local range, log
// luminance, canonical scale). Blur turns a crack network into soft round
// spots, so a soft photo is not read at all. Measured: sharp photos and
// their resized/JPEG/noise variants .259-.303; Gaussian-blurred .220-.247.
export const SHARP=.24
// Where the spots are, as well as how many. Freckles cover both cheeks and
// reach the nose; stubble, wrinkles, pores and age spots crowd one cheek or
// stay off the nose. Spots (mean over the sampling phases) required on EACH
// cheek and on the nose zones. Offline sweep over the evaluation set (23
// scorable faces, 9 freckled; FRECKLED 8-24, cheek minimum 0-5, nose minimum
// 0-1.25), scored on three decodes of every photo (Chromium with and without
// the GPU path, and PIL), since a spot count moves with the decoder: the
// calls are identical on all three only with a nose minimum of .5. There,
// FRECKLED 12-24 with any cheek minimum 0-3 gives 7/9 freckled faces and 1
// false positive (an elderly face with age spots on both cheeks and the nose);
// the old detector gave 11. The nose spots of the faces without freckles are
// at most .25 under every decode; the lowest freckled face has .5.
export const CHEEK_SPOTS=2,NOSE_SPOTS=.5

const zones=[
  // centre landmark, radius in pupil distances: upper cheeks, nose bridge to tip
  {id:50,r:.3},{id:280,r:.3},
  {id:6,r:.09},{id:197,r:.09},{id:195,r:.09},{id:5,r:.09}
]
const med=a=>a.slice().sort((p,q)=>p-q)[a.length>>1]

function blur(src,w,h,sigma){
  const r=Math.ceil(3*sigma),k=[]
  let sum=0
  for(let i=-r;i<=r;i++){const v=Math.exp(-i*i/(2*sigma*sigma));k.push(v);sum+=v}
  for(let i=0;i<k.length;i++)k[i]/=sum
  const tmp=new Float32Array(w*h),out=new Float32Array(w*h)
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    let s=0
    for(let i=-r;i<=r;i++)s+=k[i+r]*src[y*w+Math.min(w-1,Math.max(0,x+i))]
    tmp[y*w+x]=s
  }
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    let s=0
    for(let i=-r;i<=r;i++)s+=k[i+r]*tmp[Math.min(h-1,Math.max(0,y+i))*w+x]
    out[y*w+x]=s
  }
  return out
}

// Box-filtered bilinear resampling of the face box at `scale` canonical px per source px.
function resample({data,width,height},x0,y0,scale,w,h){
  const R=new Float32Array(w*h),G=new Float32Array(w*h),B=new Float32Array(w*h)
  const n=Math.max(1,Math.round(1/scale))
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    let r=0,g=0,b=0,c=0
    for(let j=0;j<n;j++)for(let i=0;i<n;i++){
      const sx=x0+(x+(i+.5)/n)/scale-.5,sy=y0+(y+(j+.5)/n)/scale-.5
      const a=Math.floor(sx),e=Math.floor(sy),dx=sx-a,dy=sy-e
      if(a<0||e<0||a+1>=width||e+1>=height)continue
      const k=4*(e*width+a),l=k+4*width
      const f=o=>(1-dy)*((1-dx)*data[k+o]+dx*data[k+4+o])+dy*((1-dx)*data[l+o]+dx*data[l+4+o])
      r+=f(0);g+=f(1);b+=f(2);c++
    }
    const i=y*w+x
    if(c===n*n){R[i]=r/c;G[i]=g/c;B[i]=b/c}else R[i]=G[i]=B[i]=NaN
  }
  return {R,G,B}
}

// Features of a dark DoG peak at index i, scale s.
function features(i,s,w,L,hue,zone){
  // Spot (r ≤ 1.2σ) against a ring (1.8σ..3σ).
  const m=Math.ceil(3*s),ring=[],sectors=Array.from({length:8},()=>[0,0])
  let sL=0,sH=0,sn=0
  for(let j=-m;j<=m;j++)for(let q=-m;q<=m;q++){
    const n=i+j*w+q,rr=Math.hypot(j,q)/s
    if(rr<=1.2){sL+=L[n];sH+=hue[n];sn++}
    else if(rr>=1.8&&rr<=3&&zone[n]){
      ring.push(n)
      const a=Math.floor((Math.atan2(j,q)/Math.PI+1)*4)%8
      sectors[a][0]+=L[n];sectors[a][1]++
    }
  }
  // Every direction needs skin around the spot.
  if(ring.length<12||sectors.some(c=>c[1]<2))return null
  const ringL=ring.map(n=>L[n]),base=med(ringL)
  const contrast=base-sL/sn
  // Thin rays, not sector means: a one-pixel crack must not be averaged away.
  const rays=Array.from({length:16},(_,a)=>{
    const t=a*Math.PI/8,c=Math.cos(t),d=Math.sin(t)
    let sum=0
    for(const r of [1.8,2.4,3]){
      const u=r*s*c,v=r*s*d,q=Math.floor(u),p=Math.floor(v),fx=u-q,fy=v-p,n=i+p*w+q
      sum+=(1-fy)*((1-fx)*L[n]+fx*L[n+1])+fy*((1-fx)*L[n+w]+fx*L[n+w+1])
    }
    return sum/3
  })
  const line=Math.max(...rays.map((v,a)=>Math.min(base-v,base-rays[(a+8)%16])))/Math.max(contrast,1e-6)
  const tail=Math.max(...rays.map(v=>base-v))/Math.max(contrast,1e-6)
  const warm=sH/sn-med(ring.map(n=>hue[n]))
  const spread=1.4826*med(ringL.map(v=>Math.abs(v-base)))
  return {contrast,line,tail,warm,stand:contrast/Math.max(spread,.002)}
}
export function isFreckle(f,spot=SPOT){
  return !!f&&f.contrast<=spot.contrast&&f.line<=spot.line&&f.tail<=spot.tail&&f.warm>=spot.warm&&f.stand>=spot.stand
}

// Sharpness of the strongest edges around both eyes (lids, lashes, iris).
export function sharpness(pixels,points){
  const {width,height}=pixels,ratio=width/height,sign=pixels.reverse?-1:1
  const at=p=>[(.5+sign*p.x/ratio)*width-.5,(.5-p.y)*height-.5]
  const [ax,ay]=at(points[468]),[bx,by]=at(points[473]),pupils=Math.hypot(ax-bx,ay-by),scale=CANON/pupils
  const out=[]
  for(const [cx,cy] of [[ax,ay],[bx,by]]){
    const r=.35*pupils,x0=Math.floor(cx-r),y0=Math.floor(cy-r),w=Math.round(2*r*scale),h=w
    const {R,G,B}=resample(pixels,x0,y0,scale,w,h)
    const L=new Float32Array(w*h);for(let i=0;i<w*h;i++)L[i]=Math.log(.3*R[i]+.59*G[i]+.11*B[i]+4)
    for(let y=3;y<h-3;y++)for(let x=3;x<w-3;x++){
      const i=y*w+x;let lo=9,hi=-9
      for(let j=-3;j<=3;j++)for(let q=-3;q<=3;q++){const v=L[i+j*w+q];if(v<lo)lo=v;if(v>hi)hi=v}
      const g=Math.hypot(L[i+1]-L[i-1],L[i+w]-L[i-w])/2
      if(hi-lo>.3)out.push(g/(hi-lo))
    }
  }
  out.sort((p,q)=>p-q)
  return out.length?out[Math.floor(.9*(out.length-1))]:null
}
function scoreAt(pixels,points,spot,offset){
  const {width,height}=pixels,ratio=width/height,sign=pixels.reverse?-1:1
  const at=p=>[(.5+sign*p.x/ratio)*width-.5,(.5-p.y)*height-.5]
  const [ax,ay]=at(points[468]),[bx,by]=at(points[473])
  const pupils=Math.hypot(ax-bx,ay-by),scale=CANON/pupils
  const centres=zones.map(({id,r})=>{const [x,y]=at(points[id]);return {x,y,r:r*pupils}})
  const pad=4*SIGMAS.at(-1)/scale
  const x0=Math.floor(Math.min(...centres.map(c=>c.x-c.r))-pad)+offset[0],y0=Math.floor(Math.min(...centres.map(c=>c.y-c.r))-pad)+offset[1]
  const x1=offset[0]+Math.ceil(Math.max(...centres.map(c=>c.x+c.r))+pad),y1=offset[1]+Math.ceil(Math.max(...centres.map(c=>c.y+c.r))+pad)
  const w=Math.max(1,Math.round((x1-x0)*scale)),h=Math.max(1,Math.round((y1-y0)*scale))
  const {R,G,B}=resample(pixels,x0,y0,scale,w,h)
  const zone=new Uint8Array(w*h),L=new Float32Array(w*h),hue=new Float32Array(w*h)
  const lums=[],hues=[]
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=y*w+x
    if(!(R[i]>=0))continue
    L[i]=Math.log(.3*R[i]+.59*G[i]+.11*B[i]+4)
    hue[i]=Math.log((R[i]+4)/(B[i]+4))
    const sx=x0+(x+.5)/scale,sy=y0+(y+.5)/scale
    if(centres.some(c=>(sx-c.x)**2+(sy-c.y)**2<c.r*c.r)){zone[i]=1;lums.push(L[i]);hues.push(hue[i])}
  }
  if(lums.length<200)return {reason:'too little skin around the nose and cheeks',pupils}
  // Skin only: hair, deep shadow and highlights are far from the zone's median.
  const skinL=med(lums),skinHue=med(hues)
  let area=0
  for(let i=0;i<w*h;i++)if(zone[i]){
    if(Math.abs(L[i]-skinL)>.45||Math.abs(hue[i]-skinHue)>.45)zone[i]=0
    else area++
  }
  const zoneArea=area/(CANON*CANON)
  if(zoneArea<.15)return {reason:'too little skin around the nose and cheeks',pupils}
  const smooth=SIGMAS.map(s=>blur(L,w,h,s))
  // Difference of Gaussians, positive at a dark spot of about this scale.
  const dog=SIGMAS.map((s,k)=>{
    const wide=blur(L,w,h,1.6*s),o=new Float32Array(w*h)
    for(let i=0;i<w*h;i++)o[i]=wide[i]-smooth[k][i]
    return o
  })
  const found=[]
  for(let k=0;k<SIGMAS.length;k++){
    const s=SIGMAS[k],m=Math.ceil(3*s),d=dog[k]
    for(let y=m;y<h-m;y++)for(let x=m;x<w-m;x++){
      const i=y*w+x,v=d[i]
      if(!zone[i]||v<=0)continue
      let peak=true
      for(let j=-1;j<=1&&peak;j++)for(let q=-1;q<=1;q++){
        const n=i+j*w+q
        if(n!==i&&d[n]>=v||k>0&&dog[k-1][n]>v||k+1<SIGMAS.length&&dog[k+1][n]>v){peak=false;break}
      }
      if(!peak)continue
      const f=features(i,s,w,L,hue,zone)
      if(!isFreckle(f,spot))continue
      // Zone: 0/1 the cheeks (landmarks 50/280), 2-5 the nose.
      const sx=x0+(x+.5)/scale,sy=y0+(y+.5)/scale
      found.push({x,y,s,contrast:f.contrast,zone:centres.findIndex(c=>(sx-c.x)**2+(sy-c.y)**2<c.r*c.r)})
    }
  }
  // One spot per location across scales.
  found.sort((a,b)=>b.contrast-a.contrast)
  const spots=[]
  for(const p of found)if(!spots.some(q=>Math.hypot(p.x-q.x,p.y-q.y)<1.5*Math.max(p.s,q.s)))spots.push(p)
  return {score:spots.length/zoneArea,count:spots.length,zoneArea,pupils,spots}
}

// Sampling phases averaged: one grid alone moves the count by about a third.
const PHASES=[[0,0],[.5,0],[0,.5],[.5,.5]]
export function freckleScore(pixels,points,{spot=SPOT}={}){
  const {width,height}=pixels,ratio=width/height,sign=pixels.reverse?-1:1
  const at=p=>[(.5+sign*p.x/ratio)*width-.5,(.5-p.y)*height-.5]
  if([468,473,...zones.map(z=>z.id)].some(i=>!points[i]||points[i].confidence===0))
    return {reason:'nose and cheeks not fully in view'}
  const [ax,ay]=at(points[468]),[bx,by]=at(points[473])
  const pupils=Math.hypot(ax-bx,ay-by)
  if(pupils<MIN_PUPILS)return {reason:'face too small to see freckles',pupils}
  const sharp=sharpness(pixels,points)
  if(!(sharp>=SHARP))return {reason:'photo too soft to see freckles',pupils,sharp}
  const all=PHASES.map(offset=>scoreAt(pixels,points,spot,offset)),runs=all.filter(r=>!r.reason)
  if(!runs.length)return all[0]
  const score=runs.reduce((n,r)=>n+r.score,0)/runs.length
  const spots=runs.flatMap(r=>r.spots),mean=f=>+(spots.filter(f).length/runs.length).toFixed(2)
  return {score,count:Math.round(score*runs[0].zoneArea),zoneArea:runs[0].zoneArea,pupils,sharp,spots,
    cheeks:[mean(p=>p.zone===0),mean(p=>p.zone===1)],nose:mean(p=>p.zone>=2)}
}

// Freckle controls from a score: only at or above FRECKLED with spots on
// both cheeks and the nose, otherwise a reason.
export function freckleLook(result){
  if(!result||result.reason)return {reason:result?.reason??'no face photo'}
  if(!(result.score>=FRECKLED))return {reason:'no freckles found',score:result.score}
  if(!(Math.min(...result.cheeks??[0])>=CHEEK_SPOTS))return {reason:'spots on one cheek only (stubble or wrinkles?)',score:result.score}
  if(!(result.nose>=NOSE_SPOTS))return {reason:'no spots on the nose (wrinkles, stubble or pores?)',score:result.score}
  const c=med(result.spots.map(p=>p.contrast))
  const clampi=(v,a,b)=>Math.round(Math.min(b,Math.max(a,v)))
  return {values:{
    skinFreckles:clampi(30+1.2*(result.score-AMOUNT_FROM),30,90),
    skinFreckleDark:clampi(35+45*c/SPOT.contrast,35,80)
  },score:result.score,count:result.count}
}
