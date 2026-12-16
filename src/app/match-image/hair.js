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

// Closest available style: nearest length, then fringe when both are known.
// styles: [{id, name, length, fringe (true|false|null)}].
export function pickHairStyle(measure,styles){
  if(!measure?.confident||!styles?.length)return null
  const want=LENGTHS.indexOf(measure.length),fringe=measure.fringe>=FRINGE
  let best=null
  for(const style of styles){
    const off=Math.abs(LENGTHS.indexOf(style.length)-want)
    const miss=style.fringe==null?.5:style.fringe===fringe?0:1
    const score=off*2+miss
    if(!best||score<best.score)best={style,score,exact:off===0&&miss===0}
  }
  return best&&{...best.style,exact:best.exact,
    differs:[...LENGTHS.indexOf(best.style.length)!==want?['length']:[],...best.style.fringe!==fringe?['fringe']:[]]}
}

// Epic cut keys carry the length class: Hair_S_ short, Hair_M_ medium,
// Hair_L_ long. Fringe is not encoded, so it is unknown (null).
export function epicStyleAttributes(cut){
  const m=/^Hair_([SML])_/.exec(cut)
  return m?{length:{S:'short',M:'medium',L:'long'}[m[1]],fringe:null}:null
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
