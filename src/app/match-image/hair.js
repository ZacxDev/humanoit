// Deterministic hair colour from photo pixels. Pure: pixels in, '#rrggbb' out.
// Samples the band around the upper face: above the brows, outside the face
// oval, inside a wider copy of the oval, and inside the person mask when the
// pose detector supplied one. The colour is the mean of the middle half of
// the samples by luminance, which drops highlights, deep shadow and a few
// stray background pixels.

// MediaPipe FACEMESH_FACE_OVAL, in order.
export const oval=[10,338,297,332,284,251,389,356,454,323,361,288,397,365,379,378,400,377,152,148,176,149,150,136,172,58,132,93,234,127,162,21,54,103,67,109]
const brows=[70,63,105,66,107,336,296,334,293,300]
export const MASKED_SCALE=1.45   // outer band with a person mask
export const UNMASKED_SCALE=1.2  // narrower without one: less background
export const MIN_SAMPLES=40
// Interquartile luminance range above which the band is mixed (background,
// veil, sculpted shading) rather than hair. Measured on real photos: black
// hair 18.9-21.8; Mona Lisa crop 126-128; marble David 76-84.
export const MAX_SPREAD=60

function insidePolygon(poly,x,y){
  let inside=false
  for(let i=0,j=poly.length-1;i<poly.length;j=i++){
    const a=poly[i],b=poly[j]
    if((a.y>y)!==(b.y>y)&&x<(b.x-a.x)*(y-a.y)/(b.y-a.y)+a.x)inside=!inside
  }
  return inside
}

// pixels: {data, width, height} RGBA rows top-down, the photo's own
// orientation. points: face landmarks in detect()'s frame (image heights
// about the centre, y up). inside(x,y): optional person mask, same frame.
export function sampleHair(pixels,points,{inside}={}){
  const {data,width,height}=pixels
  const ratio=width/height
  const poly=oval.map(i=>points[i])
  if(poly.some(p=>!p))return null
  const cx=poly.reduce((n,p)=>n+p.x,0)/poly.length,cy=poly.reduce((n,p)=>n+p.y,0)/poly.length
  const scale=inside?MASKED_SCALE:UNMASKED_SCALE
  const outer=poly.map(p=>({x:cx+(p.x-cx)*scale,y:cy+(p.y-cy)*scale}))
  const browY=Math.max(...brows.map(i=>points[i]?.y??-Infinity))
  const xs=outer.map(p=>p.x),ys=outer.map(p=>p.y)
  const toU=x=>Math.floor((.5+x/ratio)*width),toV=y=>Math.floor((.5-y)*height)
  const u0=Math.max(0,toU(Math.min(...xs))),u1=Math.min(width-1,toU(Math.max(...xs)))
  // Rows from the top of the band down to the brow line only.
  const v0=Math.max(0,toV(Math.max(...ys))),v1=Math.min(height-1,toV(browY))
  const stride=Math.max(1,Math.floor(Math.sqrt(Math.max(1,(u1-u0+1)*(v1-v0+1))/6000)))
  const samples=[]
  for(let v=v0;v<=v1;v+=stride)for(let u=u0;u<=u1;u+=stride){
    const x=((u+.5)/width-.5)*ratio,y=.5-(v+.5)/height
    if(!insidePolygon(outer,x,y)||insidePolygon(poly,x,y))continue
    if(inside&&inside(x,y)!==true)continue
    const k=4*(v*width+u)
    samples.push([data[k],data[k+1],data[k+2]])
  }
  if(samples.length<MIN_SAMPLES)return null
  const lum=([r,g,b])=>.2126*r+.7152*g+.0722*b
  samples.sort((a,b)=>lum(a)-lum(b))
  const mid=samples.slice(Math.floor(samples.length/4),Math.ceil(samples.length*3/4))
  // Interquartile luminance range: how mixed the band is.
  const spread=+(lum(mid.at(-1))-lum(mid[0])).toFixed(1)
  const mean=[0,1,2].map(c=>mid.reduce((n,s)=>n+s[c],0)/mid.length)
  return {color:'#'+mean.map(v=>Math.round(v).toString(16).padStart(2,'0')).join(''),samples:samples.length,masked:!!inside,spread,uniform:spread<=MAX_SPREAD}
}
