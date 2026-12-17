// Synthetic MediaPipe-shaped landmarks in detect()'s frame: x and y in image
// heights about the centre, y up, `confidence` per point. No photos, no weights.

// Subject-left (odd) landmarks sit at image right in a front view.
const frontLayout=[
  [0,.42],[.01,.44],[.02,.44],[.03,.44],[-.01,.44],[-.02,.44],[-.03,.44],[.05,.43],[-.05,.43],[.015,.39],[-.015,.39],
  [.1,.3],[-.1,.3],[.13,.12],[-.13,.12],[.14,-.05],[-.14,-.05],[.15,-.08],[-.15,-.08],[.145,-.09],[-.145,-.09],[.135,-.08],[-.135,-.08],
  [.07,0],[-.07,0],[.07,-.22],[-.07,-.22],[.07,-.42],[-.07,-.42],[.08,-.44],[-.08,-.44],[.06,-.46],[-.06,-.46]
]
const groups={head:[0,10],torso:[11,12,23,24],arms:[13,16],legs:[23,28],feet:[27,32]}
export const indices=name=>{
  const g=groups[name]
  return g.length===2?Array.from({length:g[1]-g[0]+1},(_,i)=>g[0]+i):g
}

// view: 'front' | 'back' | 'side'. width = shoulder width / torso length
// (torso length is 0.3 here). conf: {index: value}; regions: {name: value}.
export function pose({view='front',width,confidence=.9,regions={},conf={}}={}){
  const mirror=view==='back'?-1:1
  const points=frontLayout.map(([x,y])=>({x:x*mirror,y,confidence}))
  if(view==='side')for(const p of points)p.x*=.15
  if(width!=null){
    points[11].x=width*.3/2
    points[12].x=-width*.3/2
  }
  if(view==='back')for(const k of [0,1,2,3,4,5,6,9,10])points[k].confidence=.2
  for(const [name,value] of Object.entries(regions))for(const k of indices(name))points[k].confidence=value
  for(const [k,value] of Object.entries(conf))points[k].confidence=value
  return {points,ratio:.75}
}

// A head of radius r turned by `yaw` degrees: the nose tip (depth r)
// projects at r·sin(yaw), the lateral edges 234/454 at ∓r·cos(yaw).
// Negative yaw turns the nose to image left. height spans 10 → 152.
// `matrix` adds MediaPipe's facial transformation matrix for a pure yaw
// (column-major, R02 = sin, R22 = cos); a mirrored retry reverses its sign.
export function face({yaw=0,height=.6,cx=0,cy=0,matrix=true,retry=false}={}){
  const t=yaw*Math.PI/180,r=height*.45
  const points=Array.from({length:478},(_,i)=>({
    x:cx+r*.6*Math.cos(i*2.399)*((i%7)/7),y:cy+height*.4*Math.sin(i*2.399)*((i%5)/5),confidence:1
  }))
  points[1]={x:cx+r*Math.sin(t),y:cy,confidence:1}
  points[234]={x:cx-r*Math.cos(t),y:cy,confidence:1}
  points[454]={x:cx+r*Math.cos(t),y:cy,confidence:1}
  points[10]={x:cx,y:cy+height/2,confidence:1}
  points[152]={x:cx,y:cy-height/2,confidence:1}
  const m=retry?-t:t
  return {points,ratio:.75,retry,...(matrix?{matrix:[Math.cos(m),0,-Math.sin(m),0,0,1,0,0,Math.sin(m),0,Math.cos(m),0,0,0,0,1]}:{})}
}

// A small face in a full-length photo: the head box is ~8% of the image. As
// detectPhoto returns it, from the pose-head crop (detectHead sets `crop`).
export const fullBodyFace=()=>({...face({height:.08,cy:.42}),crop:{x:0,y:.42,side:.2}})

// MediaPipe FACEMESH_FACE_OVAL (as in src/app/match-image/hair.js).
const hairOval=[10,338,297,332,284,251,389,356,454,323,361,288,397,365,379,378,400,377,152,148,176,149,150,136,172,58,132,93,234,127,162,21,54,103,67,109]
// Synthetic photo 240x320: dark-brown hair band around a skin-coloured face
// oval, white background. Points are built in detect()'s frame.
export function scene({background=[250,250,250]}={}){
  const width=240,height=320,ratio=width/height,data=new Uint8ClampedArray(width*height*4)
  const points=[]
  const cx=0,cy=0,rx=.12,ry=.16
  hairOval.forEach((id,i)=>{
    const t=Math.PI/2-i/hairOval.length*2*Math.PI
    points[id]={x:cx+rx*Math.cos(t),y:cy+ry*Math.sin(t),confidence:1}
  })
  for(const id of [70,63,105,66,107,336,296,334,293,300])points[id]={x:0,y:.05,confidence:1}
  // Eye corners and the skin discs hair.js hairColor compares hair with
  // (cheeks 50/280, forehead 151), all on the skin oval.
  Object.assign(points,{33:{x:-.05,y:.03,confidence:1},263:{x:.05,y:.03,confidence:1},
    50:{x:-.06,y:-.04,confidence:1},280:{x:.06,y:-.04,confidence:1},151:{x:0,y:.1,confidence:1}})
  const ellipse=(x,y,s)=>((x-cx)/(rx*s))**2+((y-cy)/(ry*s))**2<=1
  const hair=(x,y)=>ellipse(x,y,1.6)&&y>-.05
  for(let v=0;v<height;v++)for(let u=0;u<width;u++){
    const x=((u+.5)/width-.5)*ratio,y=.5-(v+.5)/height
    const c=ellipse(x,y,1)?[224,180,160]:hair(x,y)&&!ellipse(x,y,1)?[52,34,26]:background
    data.set([...c,255],4*(v*width+u))
  }
  // The hair segmenter's mask of the same photo: {width, height, data}.
  const hairMask={width,height,data:new Uint8Array(width*height)}
  for(let v=0;v<height;v++)for(let u=0;u<width;u++)
    hairMask.data[v*width+u]=hair(((u+.5)/width-.5)*ratio,.5-(v+.5)/height)&&!ellipse(((u+.5)/width-.5)*ratio,.5-(v+.5)/height,1)?1:0
  return {pixels:{data,width,height},points,mask:hair,hairMask}
}

// Paint hair-coloured pixels wherever a (coarser or differently sized)
// segmenter mask says hair, outside the skin oval of scene(): a photo whose
// hair matches the mask a test hands to the match.
export function paintHair(pixels,mask,color=[52,34,26]){
  const {data,width,height}=pixels,ratio=width/height
  for(let v=0;v<height;v++)for(let u=0;u<width;u++){
    const x=((u+.5)/width-.5)*ratio,y=.5-(v+.5)/height
    if((x/.12)**2+(y/.16)**2<=1)continue
    if(mask.data[Math.floor(v*mask.height/height)*mask.width+Math.floor(u*mask.width/width)])data.set([...color,255],4*(v*width+u))
  }
  return pixels
}

