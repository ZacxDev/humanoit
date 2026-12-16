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

// A small face in a full-length photo: the head box is ~8% of the image.
export const fullBodyFace=()=>face({height:.08,cy:.42})
