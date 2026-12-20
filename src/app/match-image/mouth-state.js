// Mouth appearance read from pixels, not from blendshapes. MediaPipe reads a
// lower-lip bite (upper teeth resting on the lower lip) as mouthStretch plus
// mouthUpperUp with mouthRollLower 0; the rig renders those channels as both
// rows of teeth edge to edge, never as a bite. It also reads some closed-lip
// smiles with the inner lips apart, which renders a sliver of teeth. Neither
// shows in the blendshapes; both show in the pixels.
//
// The mouth is sampled on a grid in its own frame: u along the corner line
// (MediaPipe 61 -> 291, in corner spans about the midpoint), t down from the
// top of the upper lip (point 0, t=0) to the bottom of the lower lip (point
// 17, t=1). Each sample is scored against the lips' own colour (the median of
// samples between the outer and inner lip contours): teeth are lighter and
// less saturated than the lips, the cavity darker. A row profile of the two
// scores places teeth in the mouth, so one row of teeth (a bite, an
// upper-teeth smile) differs from two (an open smile) where a single
// brightness number would not. Pure.

export const GRID={cols:9,rows:12,u:.3,t0:0,t1:1},EDGE=.25
// Outer lip contour: samples outside it (skin above or below the lips) are
// not scored, nor those in its outer EDGE share toward the corner line: the
// contour is a polygon through 20 points, so a sample at its border can be
// skin, which is lighter and paler than the lips and would read as teeth.
const OUTER=[61,185,40,39,37,0,267,269,270,409,291,375,321,405,314,17,84,181,91,146]
const inside=(poly,x,y)=>{let c=false;for(let i=0,j=poly.length-1;i<poly.length;j=i++){const [xi,yi]=poly[i],[xj,yj]=poly[j];if((yi>y)!==(yj>y)&&x<(xj-xi)*(y-yi)/(yj-yi)+xi)c=!c}return c}

const lin=c=>(c/=255)<=.04045?c/12.92:((c+.055)/1.055)**2.4
const f=v=>v>.008856?Math.cbrt(v):7.787*v+16/116
export function lab(r,g,b){
  const R=lin(r),G=lin(g),B=lin(b)
  const x=f((.4124*R+.3576*G+.1805*B)/.95047),y=f(.2126*R+.7152*G+.0722*B),z=f((.0193*R+.1192*G+.9505*B)/1.08883)
  return [116*y-16,500*(x-y),200*(y-z)]
}

// pixels: {data, width, height, reverse?} RGBA top-down, as a face detection's
// `photo` (detect.js); points in that detection's frame.
function sampler(pixels){
  const {data,width,height}=pixels,ratio=width/height,sign=pixels.reverse?-1:1
  const at=p=>[(.5+sign*p.x/ratio)*width-.5,(.5-p.y)*height-.5]
  const read=(x,y)=>{
    const i=Math.max(0,Math.min(width-1,Math.round(x))),j=Math.max(0,Math.min(height-1,Math.round(y)))
    const k=4*(j*width+i)
    return lab(data[k],data[k+1],data[k+2])
  }
  return {at,read}
}

const median=a=>{const s=[...a].sort((x,y)=>x-y);return s.length?s[s.length>>1]:NaN}

// Lip colour: midpoints between outer and inner lip contour pairs.
const UPPER_PAIRS=[[0,13],[37,82],[267,312],[39,81],[269,311]],LOWER_PAIRS=[[17,14],[84,87],[314,317],[181,178],[405,402]]

// Score scales (CIELAB units): a sample LIGHT_SPAN lighter than the lips and
// with at most CHROMA_KEEP of their chroma scores 1 as teeth; DARK_SPAN darker
// scores 1 as cavity. EDGE and these: the grid point that best orders the 22
// derivation photos of the match eval by labelled upper teeth, lower teeth
// and cavity (numbers in the commit).
export const LIGHT_SPAN=12,CHROMA_KEEP=.4,DARK_SPAN=30

export function mouthAppearance(pixels,points){
  if(!pixels?.data||![...OUTER,13,14].every(i=>points?.[i]))return null
  const {at,read}=sampler(pixels)
  const P=i=>at(points[i])
  const [ax,ay]=P(61),[bx,by]=P(291)
  const span=Math.hypot(bx-ax,by-ay)
  if(!(span>4))return null
  const ex=[(bx-ax)/span,(by-ay)/span],ey=[-ex[1],ex[0]]
  const mx=(ax+bx)/2,my=(ay+by)/2
  // Distance along ey (down the face) of a point from the corner line.
  const down=([x,y])=>(x-mx)*ey[0]+(y-my)*ey[1]
  const top=down(P(0)),bottom=down(P(17))
  if(!(bottom-top>1))return null
  // Each lip's own colour: an upper lip is often darker than the lower, so
  // one reference would score the upper lip as cavity and a lower-lip
  // highlight as teeth. Rows above the inner upper lip (13) use the upper
  // lip's, rows below the inner lower lip (14) the lower's, rows between
  // the mean of both.
  const ref=pairs=>{
    const c=pairs.filter(([a,b])=>points[a]&&points[b]).map(([a,b])=>{
      const [x1,y1]=P(a),[x2,y2]=P(b)
      return read((x1+x2)/2,(y1+y2)/2)
    })
    return [median(c.map(v=>v[0])),median(c.map(v=>Math.hypot(v[1],v[2])))]
  }
  const up=ref(UPPER_PAIRS),lo=ref(LOWER_PAIRS),mid=[(up[0]+lo[0])/2,(up[1]+lo[1])/2]
  const t13=(down(P(13))-top)/(bottom-top),t14=(down(P(14))-top)/(bottom-top)
  const {cols,rows,u,t0,t1}=GRID
  const poly=OUTER.map(P)
  const teeth=[],cavity=[]
  for(let r=0;r<rows;r++){
    const t=t0+(t1-t0)*(r+.5)/rows,d=top+t*(bottom-top)
    const [refL,refC]=t<Math.min(t13,t14)?up:t>Math.max(t13,t14)?lo:mid
    let st=0,sc=0,n=0
    for(let c=0;c<cols;c++){
      const s=-u+2*u*(c+.5)/cols
      const x=mx+s*span*ex[0]+d*ey[0],y=my+s*span*ex[1]+d*ey[1]
      // Shrink the contour toward the corner line by EDGE.
      const k=d/(1-EDGE)-d
      if(!inside(poly,x+k*ey[0],y+k*ey[1]))continue
      n++
      const [L,A,B]=read(x,y),C=Math.hypot(A,B)
      const light=Math.max(0,Math.min(1,(L-refL)/LIGHT_SPAN))
      const pale=Math.max(0,Math.min(1,(1-C/Math.max(refC,1))/(1-CHROMA_KEEP)))
      st+=light*pale
      sc+=Math.max(0,Math.min(1,(refL-L)/DARK_SPAN))
    }
    teeth.push(n?+(st/n).toFixed(3):0);cavity.push(n?+(sc/n).toFixed(3):0)
  }
  return {teeth,cavity,lips:[up.map(v=>+v.toFixed(1)),lo.map(v=>+v.toFixed(1))],...summary(teeth,cavity)}
}

// Scalar readouts of a profile: teeth in the upper and lower halves of the
// lip height, cavity area, and the opening (rows with teeth or cavity).
export function summary(teeth,cavity){
  const n=teeth.length,h=n>>1,sum=a=>a.reduce((s,v)=>s+v,0)
  return {upperTeeth:+(sum(teeth.slice(0,h))/h).toFixed(3),lowerTeeth:+(sum(teeth.slice(h))/(n-h)).toFixed(3),
    cavityArea:+(sum(cavity)/n).toFixed(3),opening:+(teeth.reduce((s,v,i)=>s+Math.min(1,v+cavity[i]),0)/n).toFixed(3)}
}

// Distance between two appearances: mean absolute row difference of the
// teeth profile plus CAVITY_WEIGHT times that of the cavity profile.
export const CAVITY_WEIGHT=0
export function mouthDistance(a,b,cavityWeight=CAVITY_WEIGHT){
  if(!a||!b)return null
  let s=0
  for(let i=0;i<a.teeth.length;i++)s+=Math.abs(a.teeth[i]-b.teeth[i])+cavityWeight*Math.abs(a.cavity[i]-b.cavity[i])
  return +(s/a.teeth.length).toFixed(4)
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
// teeth with the lower lip below it; the bite is the lower lip rolled in
// under the upper teeth with the jaw drawn back (rig channels
// mouthLowerLipRollIn and jawBack, which no Face-panel control drives);
// jawOpen .3 with lowerLip .3 shows both rows and the cavity.
export const OPENING=['jawOpen','upperLip','lowerLip','stretch']
export const UPPER_LIP=.4,BITE_UPPER_LIP=.5,OPEN_JAW=.3,OPEN_LOWER_LIP=.3
export const BITE_RAW={jawBack:1,mouthLowerLipRollInL:1,mouthLowerLipRollInR:1}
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

// Refinements of a winning state: its own amount a step either way.
export const REFINE_STEP=.15
export function refinements(c){
  const step=(key,d)=>({...c,name:c.name+(d>0?'+':'-'),expression:{...c.expression,[key]:round((c.expression[key]??0)+d)}})
  if(c.name==='upper'||c.name==='bite')return [step('upperLip',-REFINE_STEP),step('upperLip',REFINE_STEP)]
  if(c.name==='open')return [step('jawOpen',-REFINE_STEP),step('jawOpen',REFINE_STEP)]
  return []
}

// Score of one render against the photo: appearance distance plus
// GEOMETRY_WEIGHT times the change in detector geometry from the baseline
// render (smile curvature in corner spans, eye opening relative). The corner
// span is not scored here: the width step that follows refits it to the
// photo's (mouth.js), and the choice is re-checked at the new width. The bite
// state narrows the span by ~5 % before that refit.
// Chosen on the derivation rows of the match eval (10 public + 10 Commons,
// replaying every logged candidate read over a weight grid; criteria and
// numbers in the commit): CAVITY_WEIGHT 0 (the dark-cavity profile did not
// separate the states: render gum and corner shading read as cavity),
// GEOMETRY_WEIGHT 2, KEEP_MARGIN 0.
export const GEOMETRY_WEIGHT=2,KEEP_MARGIN=0
export function stateScore(target,read,base,weights={}){
  const {cavity=CAVITY_WEIGHT,geometry=GEOMETRY_WEIGHT}=weights
  const d=mouthDistance(target,read.appearance,cavity)
  if(d==null||!read.geometry||!base.geometry)return null
  const g=Math.abs(read.geometry.curve-base.geometry.curve)+Math.abs(read.geometry.eye-base.geometry.eye)/base.geometry.eye
  return +(d+geometry*g).toFixed(4)
}

// Analysis by synthesis: render each candidate state (measure(c) ->
// {appearance, geometry} read off the render by the photo's detector, or
// null), score it on the photo's mouth appearance (target), and keep a
// non-baseline state only when it beats the baseline by KEEP_MARGIN; then try
// its refinements. Returns {name, expression, raw, before, after, tried} or
// null (baseline kept). Pure apart from measure.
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
  const [first,...rest]=mouthCandidates(expression)
  const base=await run(first)
  if(!base.read?.appearance||!base.read.geometry)return null
  base.score=stateScore(target,base.read,base.read,weights)
  let best=base
  for(const c of rest){
    const r=await run(c)
    r.score=r.read?stateScore(target,r.read,base.read,weights):null
    if(r.score!=null&&r.score<best.score)best=r
  }
  const keep=b=>b!==base&&b.score<base.score-margin
  if(!keep(best))return {kept:'baseline',before:base.score,tried}
  for(const c of refinements(best)){
    const r=await run(c)
    r.score=r.read?stateScore(target,r.read,base.read,weights):null
    if(r.score!=null&&r.score<best.score)best=r
  }
  return {kept:best.name,name:best.name,expression:best.expression,raw:best.raw,before:base.score,after:best.score,tried}
}
