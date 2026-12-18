// Detected hands as a pixel mask on the face photo, so a hand at the chin or
// on a cheek is not read as face skin. Pure. hands: detectHands() output
// (points in the photo frame: image heights about the centre, y up, never
// mirrored); toPixel: projection()'s frame-to-photo-pixel map. The face
// points stay in that same unmirrored frame on detect()'s mirrored retry, and
// toPixel itself maps them onto the mirrored pixels, so hands need no flip.

function hull(points){
  const p=[...points].sort((a,b)=>a[0]-b[0]||a[1]-b[1])
  if(p.length<3)return p
  const cross=(o,a,b)=>(a[0]-o[0])*(b[1]-o[1])-(a[1]-o[1])*(b[0]-o[0])
  const lower=[],upper=[]
  for(const q of p){while(lower.length>=2&&cross(lower.at(-2),lower.at(-1),q)<=0)lower.pop();lower.push(q)}
  for(const q of p.reverse()){while(upper.length>=2&&cross(upper.at(-2),upper.at(-1),q)<=0)upper.pop();upper.push(q)}
  return lower.slice(0,-1).concat(upper.slice(0,-1))
}
function inside(poly,x,y){
  let c=false
  for(let i=0,j=poly.length-1;i<poly.length;j=i++){
    const [ax,ay]=poly[i],[bx,by]=poly[j]
    if((ay>y)!==(by>y)&&x<(bx-ax)*(y-ay)/(by-ay)+ax)c=!c
  }
  return c
}
// The landmarks are joints, so their hull misses the flesh around them: each
// hull vertex moves out from the centre by one finger width (the distance
// between the index and middle knuckles, landmarks 5 and 9).
export function handMask(hands,toPixel){
  const polys=(hands??[]).filter(h=>h?.points?.length>=21).map(h=>{
    const px=h.points.map(p=>toPixel({x:p.x,y:p.y}))
    const width=Math.hypot(px[5][0]-px[9][0],px[5][1]-px[9][1])
    const h0=hull(px),cx=h0.reduce((s,q)=>s+q[0],0)/h0.length,cy=h0.reduce((s,q)=>s+q[1],0)/h0.length
    return h0.map(([x,y])=>{const d=Math.hypot(x-cx,y-cy)||1;return [cx+(x-cx)*(1+width/d),cy+(y-cy)*(1+width/d)]})
  })
  return polys.length?(x,y)=>polys.some(p=>inside(p,x,y)):null
}
