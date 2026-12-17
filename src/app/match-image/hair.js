// Deterministic hair colour from photo pixels and the hair segmenter's mask.
// Pure: pixels, mask and landmarks in, '#rrggbb' or a reason out.
//
// The colour is read from the pixels the segmenter calls hair, never from a
// band around the head: a band is as uniform on a bald, thinning or covered
// head as on hair, so a uniformity gate wrote skin as hair colour (white hair
// over pale skin, a headscarf). The colour is the mean of the middle half of
// the hair pixels by luminance, which drops highlights and deep shadow.

// MediaPipe FACEMESH_FACE_OVAL, in order.
export const oval=[10,338,297,332,284,251,389,356,454,323,361,288,397,365,379,378,400,377,152,148,176,149,150,136,172,58,132,93,234,127,162,21,54,103,67,109]

// Hair pixels (head box, outside the face oval, above the chin) per face box
// area below which there is too little hair to read. On the evaluation set a
// covered or sculpted head gives .015-.089 (yellowscarf, david, gambian) and
// the thinnest real hair .191 (duddridge); this sits between them.
export const HAIR_COLOR_COVER=.13
// CIELAB distance the hair colour must keep from the sampled skin. Skin read
// as hair by the old band sampler measured 4.6 and 4.7 (gambian, biden); the
// closest real hair to its skin on the set is 5.9 (blondefull). Grey and
// white hair over pale skin sits far above it (biden 14.7, curlysenior 8.3).
export const HAIR_SKIN_MARGIN=5

function insidePolygon(poly,x,y){
  let inside=false
  for(let i=0,j=poly.length-1;i<poly.length;j=i++){
    const a=poly[i],b=poly[j]
    if((a.y>y)!==(b.y>y)&&x<(b.x-a.x)*(y-a.y)/(b.y-a.y)+a.x)inside=!inside
  }
  return inside
}

const srgbLin=c=>(c/=255)<=.04045?c/12.92:((c+.055)/1.055)**2.4
const labF=t=>t>216/24389?Math.cbrt(t):(24389/27*t+16)/116
// sRGB (0-255) to CIELAB, D65.
export function toLab([r,g,b]){
  const R=srgbLin(r),G=srgbLin(g),B=srgbLin(b)
  const x=labF((.4124564*R+.3575761*G+.1804375*B)/.95047),y=labF(.2126729*R+.7151522*G+.0721750*B),
    z=labF((.0193339*R+.1191920*G+.9503041*B)/1.08883)
  return [116*y-16,500*(x-y),200*(y-z)]
}
const deltaE=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2])
const lum=([r,g,b])=>.2126*r+.7152*g+.0722*b
const midMean=s=>{
  s.sort((a,b)=>lum(a)-lum(b))
  const m=s.slice(Math.floor(s.length/4),Math.ceil(s.length*3/4))
  return [0,1,2].map(c=>m.reduce((n,p)=>n+p[c],0)/m.length)
}
const toHex=rgb=>'#'+rgb.map(v=>Math.round(v).toString(16).padStart(2,'0')).join('')
// Skin: discs on both cheeks and the forehead, a tenth of the eye span wide.
const SKIN_AT=[50,280,151]

// pixels: {data, width, height} RGBA rows top-down, the photo's own
// orientation. mask: segmentHair() output over the same photo. points: face
// landmarks in detect()'s frame (image heights about the centre, y up).
// Returns {color, cover, fromSkin} or {reason, cover?, fromSkin?}.
export function hairColor(pixels,mask,points){
  const {data,width,height}=pixels,ratio=width/height
  if([10,152,234,454,33,263,...SKIN_AT,...oval].some(i=>!points[i]))return {reason:'face not fully in view'}
  const poly=oval.map(i=>points[i])
  const top=points[10].y,chin=points[152].y,faceH=top-chin
  const faceW=Math.abs(points[454].x-points[234].x),cx=(points[454].x+points[234].x)/2
  // Head box: 1.5 face widths either side, a face height above landmark 10
  // down to the chin. Inside the oval are brows and beard; below the chin, beard.
  const hairPx=[]
  for(let v=0;v<height;v++){
    const y=.5-(v+.5)/height
    if(y>top+faceH||y<chin)continue
    for(let u=0;u<width;u++){
      const x=((u+.5)/width-.5)*ratio
      if(Math.abs(x-cx)>1.5*faceW)continue
      if(!mask.data[Math.floor(v*mask.height/height)*mask.width+Math.floor(u*mask.width/width)])continue
      if(insidePolygon(poly,x,y))continue
      const k=4*(v*width+u);hairPx.push([data[k],data[k+1],data[k+2]])
    }
  }
  const cover=+(hairPx.length/(height*height)/(faceW*faceH)).toFixed(3)
  if(cover<HAIR_COLOR_COVER)return {reason:'too little hair in view',cover}
  const skinPx=[]
  const toPx=p=>[(.5+p.x/ratio)*width,(.5-p.y)*height]
  const [ax,ay]=toPx(points[33]),[bx,by]=toPx(points[263]),r=.1*Math.hypot(bx-ax,by-ay)
  for(const i of SKIN_AT){
    const [qx,qy]=toPx(points[i])
    for(let v=Math.floor(qy-r);v<=qy+r;v++)for(let u=Math.floor(qx-r);u<=qx+r;u++){
      if(u<0||v<0||u>=width||v>=height||(u-qx)**2+(v-qy)**2>r*r)continue
      const k=4*(v*width+u);skinPx.push([data[k],data[k+1],data[k+2]])
    }
  }
  if(skinPx.length<20)return {reason:'face not fully in view',cover}
  const hair=midMean(hairPx)
  const fromSkin=+deltaE(toLab(hair),toLab(midMean(skinPx))).toFixed(1)
  if(fromSkin<HAIR_SKIN_MARGIN)return {reason:'hair too close to the skin colour (covered or bald head?)',cover,fromSkin}
  return {color:toHex(hair),cover,fromSkin}
}

// ---- Hairstyle from a hair segmentation mask (MediaPipe hair segmenter) ----
// mask: {width, height, data} with data[v*width+u] truthy for hair, top-down
// in the photo's own pixels. points: face landmarks in detect()'s frame; pose:
// optional pose landmarks (shoulders 11/12).
export const LENGTHS=['short','medium','long']
export const HAIR_MIN_AREA=.25    // hair area / face box area to trust any style call
export const FRINGE=.45           // forehead covered by hair: a fringe

export function measureHair(mask,points,pose){
  const {width,height,data}=mask,ratio=width/height
  const need=[10,152,234,454,70,300]
  if(need.some(i=>!points[i]))return null
  const hair=(x,y)=>{
    const u=Math.floor((.5+x/ratio)*width),v=Math.floor((.5-y)*height)
    return u>=0&&v>=0&&u<width&&v<height&&!!data[v*width+u]
  }
  const top=points[10].y,chin=points[152].y,faceH=top-chin
  const faceW=Math.abs(points[454].x-points[234].x),cx=(points[454].x+points[234].x)/2
  const browY=Math.max(...[70,63,105,66,107,336,296,334,293,300].map(i=>points[i]?.y??-Infinity))
  const step=1/height
  let fore=0,foreHair=0
  const x0=Math.min(points[70].x,points[300].x),x1=Math.max(points[70].x,points[300].x)
  for(let y=browY;y<=top;y+=step)for(let x=x0;x<=x1;x+=step){fore++;if(hair(x,y))foreHair++}
  // Head box: one face width either side, from a face height above the
  // forehead down to the image bottom (long hair can reach it).
  let area=0,lowest=Infinity,bottom=false,wide=0
  const left=cx-1.5*faceW,right=cx+1.5*faceW
  for(let v=0;v<height;v++){
    const y=.5-(v+.5)/height
    if(y>top+faceH)continue
    let row=0,minX=Infinity,maxX=-Infinity
    for(let u=0;u<width;u++){
      const x=((u+.5)/width-.5)*ratio
      if(x<left||x>right||!data[v*width+u])continue
      row++;minX=Math.min(minX,x);maxX=Math.max(maxX,x)
    }
    if(!row)continue
    area+=row
    lowest=Math.min(lowest,y)
    if(v>=height-2)bottom=true
    if(y>=browY&&y<=top+.3*faceH)wide=Math.max(wide,maxX-minX)
  }
  const pixel=1/(height*height)
  const coverage=area*pixel/(faceW*faceH)
  const shoulders=[11,12].map(k=>pose?.[k]).filter(p=>p?.confidence>=.5)
  const shoulderY=shoulders.length?shoulders.reduce((n,p)=>n+p.y,0)/shoulders.length:null
  const belowChin=(chin-lowest)/faceH
  const length=belowChin<.1?'short':
    (shoulderY!=null?lowest<shoulderY||bottom&&shoulderY>lowest:belowChin>=1||bottom)?'long':'medium'
  return {
    coverage:+coverage.toFixed(3),fringe:fore?+(foreHair/fore).toFixed(3):0,
    belowChin:+belowChin.toFixed(3),reachesBottom:bottom,length,
    volume:+(wide/faceW).toFixed(3),confident:coverage>=HAIR_MIN_AREA
  }
}

// Length class from how far the lowest hair reaches below the chin, in face
// heights. shoulder: the shoulder line in the same unit, when known.
export function lengthClass(belowChin,shoulder){
  return belowChin<.1?'short':belowChin>=(shoulder??1)?'long':'medium'
}

// ---- Groom attributes from strand data (not from names) ----
// Strands are portrait-local metres, Y up, +Z forward, 24 stations a curve
// (the layout of packaged MetaHuman cuts and strand-only .hair wigs). The
// face is placed in that frame from two model points: the nominal portrait
// chin (hair-studio/key.js: 1490 mm) and the eye centre (portrait/eyes.js:
// 1.6 m + 9.83 mm). The MediaPipe proportions below put the photo's own
// measuring box on the model: eye line at 0.677 and brow top at 0.848 of
// chin -> landmark 10, brow span 0.696 of that height, shoulders 0.35 below
// the chin (measured on two real photos: 0.677/0.678, 0.847/0.850,
// 0.696/0.697, 0.36/0.35). The resulting top of the box, 1.667 m, sits on
// the scalp hairline at the front (portrait/scalp.js hairline(0): 1.666 m).
export const PORTRAIT_CHIN=1.49,PORTRAIT_EYE=1.6098
export const EYE_AT=.677,BROW_AT=.848,BROW_SPAN=.696,SHOULDER_BELOW=.35
const FACE_H=(PORTRAIT_EYE-PORTRAIT_CHIN)/EYE_AT
// Fraction of strands allowed below the "lowest" hair: ignores strays.
export const LOW_TIP=.02
// Share of the brow span measured for a groom's fringe (centred).
export const FOREHEAD_CENTRE=.5
// Scalp ellipsoid of the built-in cuts (hair-studio/curves.js support()).
const skinZ=(x,y)=>.01+.105*Math.sqrt(Math.max(0,1-(x/.09)**2-((y-1.61)/.111)**2))
const STATIONS=24,STRIDE=72,CELL=.002,SKIN_GAP=.004

export function groomAttributes(fibers){
  const n=Math.floor(fibers.length/STRIDE)
  if(!n)return null
  const tips=new Float32Array(n)
  for(let i=0;i<n;i++)tips[i]=fibers[i*STRIDE+STRIDE-2]
  tips.sort()
  const lowest=tips[Math.floor(LOW_TIP*(n-1))]
  const belowChin=(PORTRAIT_CHIN-lowest)/FACE_H
  // Forehead box as measureHair reads it on the photo (brow top to
  // landmark 10), but only its central half across: hair hanging at the
  // temples covers the outer brow ends without being bangs (Bob Straight:
  // 0.449 over the full width, 0 in the centre). A cell is covered when a
  // strand passes through it in front of the skin.
  const y0=PORTRAIT_CHIN+BROW_AT*FACE_H,y1=PORTRAIT_CHIN+FACE_H,half=FOREHEAD_CENTRE*BROW_SPAN*FACE_H/2
  const cols=Math.ceil(2*half/CELL),rows=Math.ceil((y1-y0)/CELL),hit=new Uint8Array(cols*rows)
  for(let i=0;i<n;i++)for(let j=1;j<STATIONS;j++){
    const a=i*STRIDE+3*(j-1),b=a+3
    const steps=Math.max(1,Math.ceil(Math.hypot(fibers[b]-fibers[a],fibers[b+1]-fibers[a+1])/CELL))
    for(let k=0;k<=steps;k++){
      const t=k/steps,x=fibers[a]+(fibers[b]-fibers[a])*t,y=fibers[a+1]+(fibers[b+1]-fibers[a+1])*t
      if(y<y0||y>=y1||x<-half||x>=half)continue
      const z=fibers[a+2]+(fibers[b+2]-fibers[a+2])*t
      if(z>0&&z>=skinZ(x,y)-SKIN_GAP)hit[Math.floor((y-y0)/CELL)*cols+Math.floor((x+half)/CELL)]=1
    }
  }
  const fringe=hit.reduce((s,v)=>s+v,0)/hit.length
  return {length:lengthClass(belowChin,SHOULDER_BELOW),belowChin:+belowChin.toFixed(3),
    fringe:fringe>=FRINGE,fringeCover:+fringe.toFixed(3)}
}

export const REACH_WEIGHT=.25,REACH_CAP=3
// Closest style: nearest length class, then fringe, then the nearest reach
// below the chin. styles: [{id, name, length, fringe (true|false|null),
// belowChin?, installed?}]. Only installed styles are picked; a better
// match that needs a download is returned as `download` (never applied).
export function pickHairStyle(measure,styles){
  if(!measure?.confident||!styles?.length)return null
  // fringe null: the photo does not show the forehead (a back or side view);
  // no style is preferred or penalised for its fringe.
  const want=LENGTHS.indexOf(measure.length),fringe=measure.fringe==null?null:measure.fringe>=FRINGE
  const rate=style=>{
    const off=Math.abs(LENGTHS.indexOf(style.length)-want)
    const miss=fringe==null?0:style.fringe==null?.5:style.fringe===fringe?0:1
    // Tie-break within the same length and fringe: face heights between
    // the photo's reach below the chin and the style's. Capped so it never
    // outweighs a fringe miss (1). Hair cut off by the image bottom is at
    // least that long, so only a shorter style is off.
    let reach=0
    if(Number.isFinite(style.belowChin)&&Number.isFinite(measure.belowChin)){
      const d=measure.belowChin-style.belowChin
      reach=Math.min(REACH_CAP,measure.reachesBottom?Math.max(0,d):Math.abs(d))
    }
    return {style,score:off*2+miss+reach*REACH_WEIGHT,exact:off===0&&miss===0}
  }
  const best=list=>list.map(rate).reduce((a,b)=>!a||b.score<a.score?b:a,null)
  const installed=styles.filter(s=>s.installed!==false)
  const pick=best(installed),other=best(styles.filter(s=>s.installed===false))
  const download=other&&(!pick||other.score<pick.score)?{id:other.style.id,name:other.style.name,exact:other.exact}:null
  // Photo bangs and no installed style has any.
  const noBangs=fringe&&!installed.some(s=>s.fringe===true)
  // Nothing installed to apply: still report what could be downloaded.
  if(!pick)return download?{download,noBangs}:null
  return {...pick.style,exact:pick.exact,download,noBangs,
    differs:[...LENGTHS.indexOf(pick.style.length)!==want?['length']:[],...fringe!=null&&pick.style.fringe!==fringe?['fringe']:[]]}
}

// ---- Brow occlusion ----
// Fraction of each brow band (the brow landmarks, padded by a tenth of the
// eye-to-eye width above and below) covered by hair. Bangs over the brows
// otherwise get sampled as brow hair (dark, thick, straight).
export const BROW_HIDDEN=.35
const browSides=[[70,63,105,66,107],[336,296,334,293,300]]
export function browCover(mask,points){
  const {width,height,data}=mask,ratio=width/height
  if(!points[33]||!points[263])return null
  const pad=.1*Math.abs(points[263].x-points[33].x)
  return browSides.map(ids=>{
    const ps=ids.map(i=>points[i]).filter(Boolean)
    if(ps.length<3)return null
    const x0=Math.min(...ps.map(p=>p.x)),x1=Math.max(...ps.map(p=>p.x))
    const y0=Math.min(...ps.map(p=>p.y))-pad,y1=Math.max(...ps.map(p=>p.y))+pad
    let n=0,hair=0
    for(let v=Math.floor((.5-y1)*height);v<=Math.ceil((.5-y0)*height);v++)
      for(let u=Math.floor((.5+x0/ratio)*width);u<=Math.ceil((.5+x1/ratio)*width);u++){
        if(u<0||v<0||u>=width||v>=height)continue
        n++;if(data[v*width+u])hair++
      }
    return n?+(hair/n).toFixed(3):null
  })
}
