// Side-on and turned-away heads, read from the selfie multiclass segmenter
// (package 'segment'). Pure: masks, pixels and pose points in; no DOM.
//
// The face landmarker finds no face on a head turned past roughly 60° (the
// most turned face it found on the evaluation set read 60.3°) or seen from
// behind, and the pose model finds no person on some of those photos at any
// confidence. The multiclass segmenter still labels the head: hair and face
// skin. What a head shows decides what can be fitted from it:
// - a head with face skin but no detectable face is turned side-on; the side
//   the face skin sits on (relative to the hair) is the way it faces;
// - a head with (almost) no face skin is seen from behind.
// Hair colour and length are read from the segmenter's hair pixels; the face
// shape is not (no landmarks).
//
// seg: {width, height, data} category per pixel, top-down, the photo's own
// orientation (segmentPerson()). Points: detect()'s frame (image heights about
// the centre, y up).
import {oval,lengthClass,HAIR_SKIN_MARGIN} from './hair.js'
import {toLab} from '../../math/cielab.js'

export const BACKGROUND=0,HAIR=1,BODY_SKIN=2,FACE_SKIN=3
// A detected face whose oval holds less face skin than this is not a face
// (eval row capback: a face found on the back of a cap, 0.000). Every real
// face the pipeline detected on the evaluation set (49 rows) holds at least
// 0.524 (balaclava, mouth covered); the median is ~0.95. Set at half of that
// lowest real face.
export const FACE_SKIN_MIN=.25
// Head blob area (share of the photo) below which the segmenter's head is not
// read. The segmenter sees a 256x256 input; 0.005 of it is ~330 input pixels,
// a head ~18 px across. Measured head blobs: below it a full-length person
// seen far off (0.0001-0.0019: johnstonside, burnettside, sikh, grillman) and
// the dog (0.0002); the smallest head read above it is 0.0066 (sailorprofile).
export const MIN_HEAD_AREA=.005
// Face-skin share of the head blob splitting a back view from a turned face.
// No-face rows of the evaluation set: back views 0-0.19 (officeman, bikeback:
// ears and a cheek edge), side-on heads 0.395-0.877 (one backlit silhouette
// reads 0.078 and is called a back head; its body is fitted Side from the
// pose). Set in the gap, 1.5x the highest back view.
export const BACK_SKIN=.3
// Chin and face height from the ear line and the top of the head blob, in
// units of (head top - ear line). Medians over the 36 front/upper rows of the
// evaluation set with a whole-photo face and pose ears (IQR ~.62-.79 and
// ~1.07-1.29): chin 0.68 below the ears, face height (landmark 10 to chin) 1.14.
export const CHIN_BELOW_EAR=.68,FACE_PER_UNIT=1.14

function inside(poly,x,y){
  let c=false
  for(let i=0,j=poly.length-1;i<poly.length;j=i++){
    const a=poly[i],b=poly[j]
    if((a.y>y)!==(b.y>y)&&x<(b.x-a.x)*(y-a.y)/(b.y-a.y)+a.x)c=!c
  }
  return c
}
const toFrame=(seg,u,v)=>({x:((u+.5)/seg.width-.5)*seg.width/seg.height,y:.5-(v+.5)/seg.height})

// Share of the face oval the segmenter calls face skin, or null when the
// oval covers no mask pixel.
export function faceSkinShare(seg,points){
  if(!seg?.data||oval.some(i=>!points?.[i]))return null
  const poly=oval.map(i=>points[i]),ratio=seg.width/seg.height
  const xs=poly.map(p=>p.x),ys=poly.map(p=>p.y)
  const u0=Math.max(0,Math.floor((.5+Math.min(...xs)/ratio)*seg.width)),u1=Math.min(seg.width-1,Math.ceil((.5+Math.max(...xs)/ratio)*seg.width))
  const v0=Math.max(0,Math.floor((.5-Math.max(...ys))*seg.height)),v1=Math.min(seg.height-1,Math.ceil((.5-Math.min(...ys))*seg.height))
  let n=0,skin=0
  for(let v=v0;v<=v1;v++)for(let u=u0;u<=u1;u++){
    const {x,y}=toFrame(seg,u,v)
    if(!inside(poly,x,y))continue
    n++
    if(seg.data[v*seg.width+u]===FACE_SKIN)skin++
  }
  return n?skin/n:null
}

// The head: the largest 4-connected component of hair and face-skin pixels.
export function headBlob(seg){
  if(!seg?.data)return null
  const {width,height,data}=seg,n=width*height
  const head=c=>c===HAIR||c===FACE_SKIN
  const seen=new Uint8Array(n),stack=new Int32Array(n)
  let best=null
  for(let s=0;s<n;s++){
    if(seen[s]||!head(data[s]))continue
    let top=0,count=0
    const members=[]
    seen[s]=1;stack[top++]=s
    while(top){
      const i=stack[--top];members.push(i);count++
      const u=i%width,v=(i-u)/width
      if(u>0&&!seen[i-1]&&head(data[i-1])){seen[i-1]=1;stack[top++]=i-1}
      if(u<width-1&&!seen[i+1]&&head(data[i+1])){seen[i+1]=1;stack[top++]=i+1}
      if(v>0&&!seen[i-width]&&head(data[i-width])){seen[i-width]=1;stack[top++]=i-width}
      if(v<height-1&&!seen[i+width]&&head(data[i+width])){seen[i+width]=1;stack[top++]=i+width}
    }
    if(!best||count>best.length)best=members
  }
  if(!best)return null
  let u0=width,u1=-1,v0=height,v1=-1,hairN=0,skinN=0,hx=0,sx=0,skinTop=height,skinBottom=-1,hairBottom=-1
  for(const i of best){
    const u=i%width,v=(i-u)/width
    u0=Math.min(u0,u);u1=Math.max(u1,u);v0=Math.min(v0,v);v1=Math.max(v1,v)
    if(data[i]===FACE_SKIN){skinN++;sx+=u;skinTop=Math.min(skinTop,v);skinBottom=Math.max(skinBottom,v)}
    else{hairN++;hx+=u;hairBottom=Math.max(hairBottom,v)}
  }
  const y=v=>.5-(v+.5)/height
  return {members:best,area:best.length/n,hair:hairN,faceSkin:skinN,faceShare:skinN/best.length,
    // Face skin left of the hair: the nose points to image left.
    offset:skinN&&hairN?(sx/skinN-hx/hairN)/(u1-u0+1):null,
    top:y(v0),bottom:y(v1),skinTop:skinN?y(skinTop):null,skinBottom:skinN?y(skinBottom):null,
    hairBottom:hairN?y(hairBottom):null,reachesBottom:hairBottom>=height-2}
}

// What the head shows when no face was accepted: {view:'profile', side} for
// face skin without a face, {view:'back'} for a head without face skin, else
// null with a reason.
export function headView(seg){
  const blob=headBlob(seg)
  if(!blob)return {view:null,reason:'no head in the segmentation'}
  if(blob.area<MIN_HEAD_AREA)return {view:null,blob,reason:'head too small'}
  if(blob.faceShare<BACK_SKIN)return {view:'back',side:null,blob}
  if(blob.offset==null)return {view:null,blob,reason:'no hair beside the face'}
  return {view:'profile',side:blob.offset<0?'Left':'Right',blob}
}

// ---- Hair from the head blob ----
const lum=([r,g,b])=>.2126*r+.7152*g+.0722*b
const midMean=s=>{
  s.sort((a,b)=>lum(a)-lum(b))
  const m=s.slice(Math.floor(s.length/4),Math.ceil(s.length*3/4))
  return [0,1,2].map(c=>m.reduce((n,p)=>n+p[c],0)/m.length)
}
const toHex=rgb=>'#'+rgb.map(v=>Math.round(v).toString(16).padStart(2,'0')).join('')
const deltaE=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2])

// Chin and face height in detect()'s frame: from the pose ears when both are
// seen, else from the face skin's lowest row (a side-on head).
export function headScale(blob,pose,visible=.5){
  const ears=[7,8].map(k=>pose?.[k]).filter(p=>p&&p.confidence>=visible)
  if(ears.length===2){
    const ear=(ears[0].y+ears[1].y)/2,unit=blob.top-ear
    if(unit>0)return {chin:ear-CHIN_BELOW_EAR*unit,faceH:FACE_PER_UNIT*unit,from:'ears'}
  }
  if(blob.skinBottom!=null&&blob.top>blob.skinBottom){
    const unit=(blob.top-blob.skinBottom)/(1+CHIN_BELOW_EAR)
    return {chin:blob.skinBottom,faceH:FACE_PER_UNIT*unit,from:'face skin'}
  }
  return null
}

// Hair pixels of the head per face height squared below which the hair is
// not read: a floor against a few stray hair pixels, not a bald-head test
// (a shaved scalp reads as hair to the segmenter: policeback 1.74). Half the
// least hair read on a real head of the evaluation set (profile2, 0.195).
export const VIEW_HAIR_MIN=.1
// Length class as measureHair defines it, from the head blob. fringe: null
// (the forehead is not seen).
export function measureViewHair(seg,blob,pose){
  const scale=headScale(blob,pose)
  if(!scale||blob.hairBottom==null)return null
  const {chin,faceH}=scale
  const pixel=1/(seg.height*seg.height)
  const coverage=blob.hair*pixel/(faceH*faceH)
  const belowChin=(chin-blob.hairBottom)/faceH
  const shoulders=[11,12].map(k=>pose?.[k]).filter(p=>p?.confidence>=.5)
  const shoulderY=shoulders.length?shoulders.reduce((n,p)=>n+p.y,0)/shoulders.length:null
  const length=shoulderY!=null?(belowChin<.1?'short':blob.hairBottom<shoulderY||blob.reachesBottom?'long':'medium'):
    blob.reachesBottom&&belowChin>=.1?'long':lengthClass(belowChin)
  return {coverage:+coverage.toFixed(3),fringe:null,belowChin:+belowChin.toFixed(3),reachesBottom:blob.reachesBottom,
    length,volume:null,confident:coverage>=VIEW_HAIR_MIN,from:scale.from}
}

// Hair colour: the mean of the middle half (by luminance) of the head blob's
// hair pixels, as hair.js hairColor reads the front hair. Skin is the
// segmenter's face and body skin anywhere in the photo; the hair must keep
// hair.js HAIR_SKIN_MARGIN from it, as on a front photo.
export function viewHairColor(pixels,seg,blob,measure){
  if(!measure)return {reason:'head not measured'}
  if(!measure.confident)return {reason:'too little hair in view',cover:measure.coverage}
  const {data,width,height}=pixels
  const at=i=>{
    const u=i%seg.width,v=(i-u)/seg.width
    const k=4*(Math.min(height-1,Math.floor((v+.5)*height/seg.height))*width+Math.min(width-1,Math.floor((u+.5)*width/seg.width)))
    return [data[k],data[k+1],data[k+2]]
  }
  const hair=[]
  for(const i of blob.members)if(seg.data[i]===HAIR)hair.push(at(i))
  const skin=[]
  for(let i=0;i<seg.data.length;i++)if(seg.data[i]===FACE_SKIN||seg.data[i]===BODY_SKIN)skin.push(at(i))
  const color=midMean(hair)
  const fromSkin=skin.length>=20?+deltaE(toLab(color),toLab(midMean(skin))).toFixed(1):null
  if(fromSkin!=null&&fromSkin<HAIR_SKIN_MARGIN)return {reason:'hair too close to the skin colour (covered or bald head?)',cover:measure.coverage,fromSkin}
  return {color:toHex(color),cover:measure.coverage,fromSkin}
}
