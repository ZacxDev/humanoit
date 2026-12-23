// Mouth appearance read from the photo, not from blendshapes. MediaPipe reads
// a lower-lip bite (upper teeth resting on the lower lip) as mouthStretch plus
// mouthUpperUp with mouthRollLower 0; the rig renders those channels as both
// rows of teeth edge to edge, never as a bite. It also reads some closed-lip
// smiles with the inner lips apart, which renders a sliver of teeth. Neither
// shows in the blendshapes; both show in the image.
//
// The face is parsed into lips and teeth by a learned segmenter
// (mouth-parser.js), run on a square crop around the landmarks. The parse is
// then sampled on a grid in the mouth's own frame: u along the corner line
// (MediaPipe 61 -> 291, in corner spans about the midpoint), t down from the
// top of the upper lip (point 0, t=0) to the bottom of the lower lip (point
// 17, t=1). Each row gives the share of teeth, lips and inner mouth that is
// neither (the dark cavity: inside the inner-lip contour, not lips, not
// teeth). The profiles place the teeth, so one row, two rows and a closed
// mouth differ; on photos they do not tell a bite from an upper-teeth smile,
// which the column shape below (biteShape) does.
// Teeth are a class here, not a colour: dim or yellow teeth still count.
export const GRID={cols:9,rows:12,u:.3,t0:-.1,t1:1.1,sub:3},CROP=1.35
const INNER=[78,191,80,81,82,13,312,311,310,415,308,324,318,402,317,14,87,178,88,95]
const OUTER=[61,185,40,39,37,0,267,269,270,409,291,375,321,405,314,17,84,181,91,146]
const inside=(poly,x,y)=>{let c=false;for(let i=0,j=poly.length-1;i<poly.length;j=i++){const [xi,yi]=poly[i],[xj,yj]=poly[j];if((yi>y)!==(yj>y)&&x<(xj-xi)*(y-yi)/(yj-yi)+xi)c=!c}return c}
export const LIPS=6,TEETH=7

// pixels: {data, width, height, reverse?} RGBA top-down, as a face detection's
// `photo` (detect.js); points in that detection's frame.
const toPixel=pixels=>{
  const {width,height}=pixels,ratio=width/height,sign=pixels.reverse?-1:1
  return p=>[(.5+sign*p.x/ratio)*width-.5,(.5-p.y)*height-.5]
}

// A size x size RGBA crop, square around the landmarks' bounding box widened
// by CROP (bilinear), and the map from pixel coordinates into it.
export function faceCrop(pixels,points,size){
  const at=toPixel(pixels),xy=points.filter(Boolean).map(at)
  const xs=xy.map(p=>p[0]),ys=xy.map(p=>p[1])
  const cx=(Math.min(...xs)+Math.max(...xs))/2,cy=(Math.min(...ys)+Math.max(...ys))/2
  const side=CROP*Math.max(Math.max(...xs)-Math.min(...xs),Math.max(...ys)-Math.min(...ys))
  const x0=cx-side/2,y0=cy-side/2,k=side/size
  const {data,width,height}=pixels,rgba=new Uint8ClampedArray(size*size*4)
  for(let j=0;j<size;j++)for(let i=0;i<size;i++){
    const fx=Math.max(0,Math.min(width-1,x0+(i+.5)*k-.5)),fy=Math.max(0,Math.min(height-1,y0+(j+.5)*k-.5))
    const ix=Math.min(width-2,Math.floor(fx)),iy=Math.min(height-2,Math.floor(fy)),ax=fx-ix,ay=fy-iy
    for(let c=0;c<3;c++){
      const v=(1-ay)*((1-ax)*data[4*(iy*width+ix)+c]+ax*data[4*(iy*width+ix+1)+c])+ay*((1-ax)*data[4*((iy+1)*width+ix)+c]+ax*data[4*((iy+1)*width+ix+1)+c])
      rgba[4*(j*size+i)+c]=v
    }
    rgba[4*(j*size+i)+3]=255
  }
  return {rgba,size,toCrop:([x,y])=>[(x-x0)/k-.5,(y-y0)/k-.5]}
}

// Inside the inner-lip contour the parser often marks only part of the teeth
// (or none, on a blurred photo) and can miss dark lips altogether. There each
// sample is ranked by brightness against two anchors read from the same crop:
// the parser's own teeth there (median luma), and the lip band between the
// outer and inner contours (median luma). Brighter than halfway to the teeth
// anchor is teeth; with no teeth anchor, LIGHT above the lips is teeth; DARK
// below the lips is cavity; anything else is lips (a closed seam). Outside
// the inner contour the parser's lips and teeth are used, and the rest of the
// outer contour counts as lips.
// LIGHT 10, DARK 10: round-3 stage 1 on the derivation photos with the
// BiSeNetV2 parser (27 photos; ordered pairs 292.5 vs 289 at 20/20; LIGHT
// does not change the pairs, the grid's first index is kept).
export const LIGHT=10,DARK=10,ANCHOR=20
const luma=(rgba,i)=>.299*rgba[4*i]+.587*rgba[4*i+1]+.114*rgba[4*i+2]
const median=a=>{const s=Float64Array.from(a).sort();return s.length?s[s.length>>1]:NaN}

// parse(rgba, size) -> Uint8Array(size*size) of classes (mouth-parser.js).
export function mouthAppearance(pixels,points,parse,size=384,{light=LIGHT,dark=DARK}={}){
  if(!pixels?.data||!parse||![0,17,61,291,...OUTER,...INNER].every(i=>points?.[i]))return null
  const at=toPixel(pixels),P=i=>at(points[i])
  const [ax,ay]=P(61),[bx,by]=P(291)
  const span=Math.hypot(bx-ax,by-ay)
  if(!(span>4))return null
  const ex=[(bx-ax)/span,(by-ay)/span],ey=[-ex[1],ex[0]]
  const mx=(ax+bx)/2,my=(ay+by)/2
  const down=([x,y])=>(x-mx)*ey[0]+(y-my)*ey[1]
  const top=down(P(0)),bottom=down(P(17))
  if(!(bottom-top>1))return null
  const crop=faceCrop(pixels,points,size),classes=parse(crop.rgba,size)
  const inner=INNER.map(P).map(crop.toCrop),outer=OUTER.map(P).map(crop.toCrop)
  // Anchors over the crop pixels within the outer contour's bounding box.
  const xs=outer.map(p=>p[0]),ys=outer.map(p=>p[1])
  const teethL=[],lipL=[]
  for(let j=Math.max(0,Math.floor(Math.min(...ys)));j<=Math.min(size-1,Math.ceil(Math.max(...ys)));j++)
    for(let i=Math.max(0,Math.floor(Math.min(...xs)));i<=Math.min(size-1,Math.ceil(Math.max(...xs)));i++){
      const k=j*size+i
      if(inside(inner,i,j)){if(classes[k]===TEETH)teethL.push(luma(crop.rgba,k))}
      else if(inside(outer,i,j)&&classes[k]!==TEETH)lipL.push(luma(crop.rgba,k))
    }
  const lipsAt=median(lipL),teethAt=teethL.length>=ANCHOR?median(teethL):null
  const classify=(i,j)=>{
    const k=j*size+i,cls=classes[k]
    if(inside(inner,i,j)){
      if(cls===TEETH)return TEETH
      const L=luma(crop.rgba,k)
      if(teethAt!=null?L>=(teethAt+lipsAt)/2:L>=lipsAt+light)return TEETH
      return L<=lipsAt-dark?0:LIPS
    }
    if(cls===TEETH||cls===LIPS)return cls
    return inside(outer,i,j)?LIPS:1
  }
  const {cols,rows,u,t0,t1,sub}=GRID
  const teeth=[],lips=[],cavity=[]
  for(let r=0;r<rows;r++){
    let nt=0,nl=0,nc=0,n=0
    for(let a=0;a<sub;a++){
      const t=t0+(t1-t0)*(r+(a+.5)/sub)/rows,d=top+t*(bottom-top)
      for(let c=0;c<cols*sub;c++){
        const s=-u+2*u*(c+.5)/(cols*sub)
        const [i,j]=crop.toCrop([mx+s*span*ex[0]+d*ey[0],my+s*span*ex[1]+d*ey[1]]).map(Math.round)
        if(i<0||j<0||i>=size||j>=size)continue
        n++
        const k=classify(i,j)
        if(k===TEETH)nt++
        else if(k===LIPS)nl++
        else if(k===0)nc++
      }
    }
    teeth.push(n?+(nt/n).toFixed(3):0);lips.push(n?+(nl/n).toFixed(3):0);cavity.push(n?+(nc/n).toFixed(3):0)
  }
  const sample=(s,t)=>{
    const d=top+t*(bottom-top)
    const [i,j]=crop.toCrop([mx+s*span*ex[0]+d*ey[0],my+s*span*ex[1]+d*ey[1]]).map(Math.round)
    return i<0||j<0||i>=size||j>=size?1:classify(i,j)
  }
  const gap=Math.hypot(points[13].x-points[14].x,points[13].y-points[14].y),corners=Math.hypot(points[61].x-points[291].x,points[61].y-points[291].y)
  return {teeth,lips,cavity,anchors:{lips:+lipsAt.toFixed(1),teeth:teethAt==null?null:+teethAt.toFixed(1)},...summary(teeth,lips,cavity),...biteShape(sample),
    opening:+(gap/corners).toFixed(4)}
}

// A bite hides the lower lip under the upper teeth; an upper-teeth smile
// leaves it showing below them. Per column of the mouth frame (BITE_GRID:
// cols across u, rows over the same t range as GRID) that shows teeth: the
// lower lip visible below the teeth's lowest sample (its lowest lip sample
// minus the teeth's), over the upper lip's height above the teeth (the
// teeth's first sample minus the column's first lip sample). lowerLipRatio
// is the median over columns with an upper lip above the teeth; teethCols
// counts the columns with teeth. sample(u, t) -> class.
export const BITE_GRID={cols:27,rows:60}
export function biteShape(sample){
  const {u,t0,t1}=GRID,{cols,rows}=BITE_GRID,ratios=[]
  // Column strings preserve all classified samples in the JSON eval trace.
  const grid=[]
  let teethCols=0
  for(let c=0;c<cols;c++){
    const s=-u+2*u*(c+.5)/cols,col=[]
    for(let r=0;r<rows;r++){const t=t0+(t1-t0)*(r+.5)/rows;col.push({t,k:sample(s,t)})}
    grid.push(col.map(x=>x.k).join(''))
    const teeth=col.filter(x=>x.k===TEETH)
    if(!teeth.length)continue
    teethCols++
    const first=teeth[0].t,last=teeth.at(-1).t,lips=col.filter(x=>x.k===LIPS)
    const below=lips.filter(x=>x.t>last),upperLip=lips.length&&lips[0].t<first?first-lips[0].t:0
    if(upperLip>0)ratios.push((below.length?below.at(-1).t-last:0)/upperLip)
  }
  const ratio=median(ratios)
  return {grid,teethCols,lowerLipRatio:Number.isNaN(ratio)?null:+ratio.toFixed(3)}
}

// Read as a bite: teeth showing, and less lower lip below them than
// BITE_RATIO upper-lip heights. BITE_RATIO 1.4835: round-4 stage 1 on the
// derivation photos (33 rows, photo pixels only; the threshold that reads the
// most of the 11 bites as a bite while keeping >= 18 of the 22 others not).
export const BITE_RATIO=1.4835
export const readsAsBite=a=>!!a&&a.teethCols>0&&a.lowerLipRatio!=null&&a.lowerLipRatio<BITE_RATIO

// A wide laugh can look tucked when brightness fill misses part of the
// teeth. Allow a wide opening only with little cavity: a tall continuous
// tooth band can still be a bite. Keep near-seams out of the bite search.
export const OPEN_MIN=.0036,OPEN_MAX=.2113,MAX_WIDE_CAVITY=.05
export const photoReadsAsBite=a=>readsAsBite(a)&&a.opening>=OPEN_MIN&&
  (a.opening<=OPEN_MAX||(a.cavityArea!=null&&a.cavityArea<=MAX_WIDE_CAVITY))

// Scalar readouts: teeth above and below the middle of the lip height, lower
// lip left showing below the teeth, cavity, all as shares of rows.
export function summary(teeth,lips,cavity){
  const n=teeth.length,h=n>>1,mean=a=>+(a.reduce((s,v)=>s+v,0)/a.length).toFixed(3)
  return {upperTeeth:mean(teeth.slice(0,h)),lowerTeeth:mean(teeth.slice(h)),lowerLip:mean(lips.slice(h)),cavityArea:mean(cavity)}
}

// Distance between two appearances: mean absolute row difference of the
// teeth profile, plus LIP_WEIGHT times that of the lips and CAVITY_WEIGHT
// times that of the cavity.
export const LIP_WEIGHT=1,CAVITY_WEIGHT=.5
export function mouthDistance(a,b,{lip=LIP_WEIGHT,cavity=CAVITY_WEIGHT}={}){
  if(!a||!b)return null
  let s=0
  for(let i=0;i<a.teeth.length;i++)s+=Math.abs(a.teeth[i]-b.teeth[i])+lip*Math.abs(a.lips[i]-b.lips[i])+cavity*Math.abs(a.cavity[i]-b.cavity[i])
  return +(s/a.teeth.length).toFixed(4)
}

// The parser has a single teeth class. Compare its visible lower edge
// and the clearance to the first lip below, without assigning dental rows.
const tooth=String(TEETH),lip=String(LIPS)
function describeGrid(grid){
  const {cols,rows}=BITE_GRID
  if(!Array.isArray(grid)||grid.length!==cols||!grid.every(col=>typeof col==='string'&&col.length===rows))return null
  let teeth=0,lips=0
  const edges=grid.map(col=>{
    for(const k of col){
      if(k===tooth)teeth++
      if(k===lip)lips++
    }
    const y=col.lastIndexOf(tooth)
    if(y<0)return null
    const below=col.indexOf(lip,y+1)
    return {y,gap:below<0?null:below-y-1}
  })
  return {grid,edges,teeth,lips}
}

// Align both classes and their edges by the SAME offset. Count intersections
// in the overlap only, but use full areas for unions so moving a stray tooth
// out of frame never erases its cost.
function alignedLoss(a,b,dx,dy){
  const {cols,rows}=BITE_GRID
  let teeth=0,lips=0,boundary=0,n=0
  for(let x=Math.min(0,dx);x<cols+Math.max(0,dx);x++){
    const left=a.grid[x],right=b.grid[x-dx]
    if(left&&right){
      for(let y=Math.max(0,dy);y<rows+Math.min(0,dy);y++){
        if(left[y]!==right[y-dy])continue
        if(left[y]===tooth)teeth++
        if(left[y]===lip)lips++
      }
    }
    const p=a.edges[x],q=b.edges[x-dx]
    if(!p&&!q)continue
    n++
    if(!p||!q){boundary++;continue}
    const gap=p.gap==null||q.gap==null?Number(p.gap!==q.gap):Math.abs(p.gap-q.gap)/rows
    boundary+=(Math.abs(p.y-(q.y+dy))/rows+gap)/2
  }
  const tu=a.teeth+b.teeth-teeth,lu=a.lips+b.lips-lips
  const classes=Number(tu>0)+Number(lu>0)
  const regions=classes?((tu?1-teeth/tu:0)+(lu?1-lips/lu:0))/classes:0
  return (regions+(n?boundary/n:0))/2
}

export function spatialDistance(photo,render){
  const a=describeGrid(photo?.grid),b=describeGrid(render?.grid)
  if(!a||!b)return null
  let best=Infinity
  for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++)
    best=Math.min(best,alignedLoss(a,b,dx,dy))
  return +best.toFixed(4)
}

// Detector geometry the search must not trade away: smile curvature (corner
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

// Mouth states the search renders, from the expression the blendshapes gave.
// The channels that part the lips (OPENING) are what the states change; the
// smile and everything else is kept. The amounts are rig reachability-grid
// values (front renders of 7 identities): upperLip .4 shows one row of upper
// teeth with the lower lip below it; the bite is the upper incisors resting
// on a full lower lip (rig channels mouthLowerLipBiteL/R, which no Face-panel
// control drives; round 12: the earlier roll-in + jawBack recipe rolled the
// lower lip away and showed a tall tooth band unlike real bites);
// jawOpen .3 with lowerLip .3 shows both rows and the cavity.
export const OPENING=['jawOpen','upperLip','lowerLip','stretch']
export const UPPER_LIP=.4,BITE_UPPER_LIP=.5,OPEN_JAW=.3,OPEN_LOWER_LIP=.3
export const BITE_RAW={mouthLowerLipBiteL:1,mouthLowerLipBiteR:1}
const round=v=>+Math.max(0,Math.min(1,v)).toFixed(2)
export function mouthCandidates(expression={}){
  const rest=Object.fromEntries(Object.entries(expression).filter(([k])=>!OPENING.includes(k)))
  const out=[{name:'baseline',expression:{...expression},raw:{}}]
  if(OPENING.some(k=>expression[k]))out.push({name:'closed',expression:rest,raw:{}})
  out.push({name:'upper',expression:{...rest,upperLip:UPPER_LIP},raw:{}},
    {name:'bite',expression:{...rest,upperLip:BITE_UPPER_LIP},raw:{...BITE_RAW}},
    {name:'open',expression:{...expression,jawOpen:round(Math.max(expression.jawOpen??0,OPEN_JAW)),
      lowerLip:round(Math.max(expression.lowerLip??0,OPEN_LOWER_LIP))},raw:{}})
  return out
}

// Change one dimension at a time: lift or jaw, then bite intensity and side.
export const REFINE_STEP=.15
export function refinements(c){
  const step=(key,d)=>({...c,name:c.name+(d>0?'+':'-'),expression:{...c.expression,[key]:round((c.expression[key]??0)+d)}})
  if(c.name==='upper'||c.name==='bite'){
    const lifts=[step('upperLip',-REFINE_STEP),step('upperLip',REFINE_STEP)]
    if(c.name==='upper')return lifts
    const pressure=(name,l,r)=>({...c,name,raw:{...c.raw,mouthLowerLipBiteL:l,mouthLowerLipBiteR:r}})
    return [...lifts,pressure('biteL',1,0),pressure('biteR',0,1)]
  }
  if(c.name==='open')return [step('jawOpen',-REFINE_STEP),step('jawOpen',REFINE_STEP)]
  return []
}

// Preserve the exposure of a close detected pose, or soften a one-sided
// bite toward a competing upper smile. These probes still have to win.
function lightBites(base,ordinary,side,margin){
  const half={mouthLowerLipBiteL:.5,mouthLowerLipBiteR:.5}
  if(ordinary===base){
    const a=base.read.appearance
    if(!base.expression.upperLip||!a.teethCols)return []
    // Keep the detected pose, including its opening. Try full pressure
    // before additional lift, coalescing the upper limit at 1.
    const lift=base.expression.upperLip
    const poses=[{name:'bitePose',expression:{...base.expression},raw:half}]
    const lifts=[...new Set([lift,round(lift+REFINE_STEP),1])]
    for(const [i,upperLip] of lifts.entries()){
      poses.push({name:'biteFull'+i,expression:{...base.expression,upperLip},raw:{...BITE_RAW}})
    }
    // Depression pulls the lower lip away even at full bite pressure.
    // Release it independently of stretch and jaw before changing either.
    if(base.expression.lowerLip)poses.push({name:'biteRelease',
      expression:{...base.expression,lowerLip:0},raw:{...BITE_RAW}})
    return poses
  }
  if(!ordinary.name.startsWith('upper'))return []
  const lift=upperLip=>({...ordinary.expression,upperLip})
  const out=[{name:'biteLight',expression:lift(round(BITE_UPPER_LIP-REFINE_STEP)),raw:half}]
  if(side&&Math.abs(side.score-ordinary.score)<=margin){
    const raw={mouthLowerLipBiteL:side.raw.mouthLowerLipBiteL/2,mouthLowerLipBiteR:side.raw.mouthLowerLipBiteR/2}
    out.push({name:'biteBlend',expression:lift(round((ordinary.expression.upperLip+side.expression.upperLip)/2)),raw})
  }
  return out
}

// A nearly shut baseline eye makes relative motion very expensive.
// Charge only increased error against the photo, independently for each
// feature. The subsequent width fit still handles corner span.
export const GEOMETRY_WEIGHT=.5,KEEP_MARGIN=.05
export function stateScore(target,read,base,weights={}){
  const {geometry=GEOMETRY_WEIGHT}=weights
  // Only old traces without either grid use the legacy profile score.
  const d=target?.grid||read.appearance?.grid
    ?spatialDistance(target,read.appearance)
    :mouthDistance(target,read.appearance,weights)
  if(d==null||!read.geometry||!base.geometry)return null
  const photo=target.geometry?.eye>0?target.geometry:base.geometry
  const worse=k=>Math.max(0,Math.abs(read.geometry[k]-photo[k])-Math.abs(base.geometry[k]-photo[k]))
  const g=worse('curve')+worse('eye')/photo.eye
  return +(d+geometry*g).toFixed(4)
}

// Visible contact alone also occurs on upper smiles. Only break a close
// score tie if the projected tooth area is closer to the photo as well.
const toothArea=a=>a.grid.reduce((n,c)=>n+c.split(tooth).length-1,0)
export function contactPriority(target,pick,score,ordinary,otherScore,margin=KEEP_MARGIN){
  if(!photoReadsAsBite(target)||!(pick.appearance?.touching>0)||score==null||otherScore==null||
    score>+(otherScore+margin).toFixed(4)||!target.grid||!pick.appearance.grid||!ordinary.appearance?.grid)return false
  const area=toothArea(target)
  return Math.abs(toothArea(pick.appearance)-area)<Math.abs(toothArea(ordinary.appearance)-area)
}

// Analysis by synthesis: render each candidate state (measure(c) ->
// {appearance, geometry} read off the render by the photo's detector, or
// null), score it on the photo's mouth appearance (target), and keep a
// non-baseline state on a margin win or guarded contact. Returns a trace even
// when the baseline wins. Pure apart from measure.
export async function chooseMouthState(target,expression,measure,weights={}){
  const {margin=KEEP_MARGIN}=weights
  if(!target)return null
  const tried=[]
  const run=async c=>{
    const read=await measure(c)
    const row={name:c.name,expression:c.expression,raw:c.raw,read}
    tried.push(row)
    return row
  }
  const [first,...all]=mouthCandidates(expression)
  const base=await run(first)
  if(!base.read?.appearance||!base.read.geometry)return null
  base.score=stateScore(target,base.read,base.read,weights)
  if(base.score==null)return null
  const score=async c=>{
    const r=await run(c)
    r.score=r.read?stateScore(target,r.read,base.read,weights):null
    return r
  }
  // The canonical pose can lose by a large margin even when a lift
  // refinement wins. Prune by photo evidence before paying for any probes.
  let best=base,bite=null
  for(const c of all){
    if(c.name==='bite'){
      if(photoReadsAsBite(target))bite=await score(c)
      continue
    }
    const r=await score(c)
    if(r.score!=null&&r.score<best.score)best=r
  }
  if(best.score<base.score-margin){
    for(const c of refinements(best)){
      const r=await score(c)
      if(r.score!=null&&r.score<best.score)best=r
    }
  }
  const closest=best,ordinary=best.score<base.score-margin?best:base
  if(bite){
    const limit=base.score-Math.min(margin,margin*base.score)
    let side=null,priority=null
    const consider=r=>{
      if(r.score==null||!(r.read.appearance.touching>0))return
      const n=r.read.appearance.touching,previous=priority?.read.appearance.touching
      if(!closest.name.startsWith('open')&&contactPriority(target,r.read,r.score,ordinary.read,closest.score,margin)&&
        (!priority||n>previous||(n===previous&&r.score<priority.score)))priority=r
      if((r.name==='biteL'||r.name==='biteR')&&(!side||r.score<side.score))side=r
      if(r.score<limit&&r.score<best.score)best=r
    }
    consider(bite)
    for(const c of refinements(bite))consider(await score(c))
    if(best===ordinary){
      for(const c of lightBites(base,ordinary,side,margin))consider(await score(c))
    }
    if(best===closest&&priority)best=priority
  }
  if(!best.name.startsWith('bite'))best=ordinary
  if(best===base)return {kept:'baseline',before:base.score,tried}
  return {kept:best.name,name:best.name,expression:best.expression,raw:best.raw,before:base.score,after:best.score,tried}
}
