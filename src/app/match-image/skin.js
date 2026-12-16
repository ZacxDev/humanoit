// Photo white balance from the sclera, before skin colour sampling. Pure:
// pixels and landmarks in, numbers out. pixels: {data, width, height,
// reverse?} RGBA top-down (reverse: drawn mirrored, as a detect() retry);
// points: face landmarks in detect()'s frame (image heights about the
// centre, y up).

const eyes=[
  {contour:[33,7,163,144,145,153,154,155,133,173,157,158,159,160,161,246],iris:[468,469]},
  {contour:[263,249,390,373,374,380,381,382,362,398,384,385,386,387,388,466],iris:[473,474]}
]
// A healthy sclera is a slightly warm white, not neutral grey.
export const SCLERA=[1,.97,.94]
export const GAIN_LIMIT=[.75,1.33]
export const MIN_SCLERA=30

const lum=(r,g,b)=>.2126*r+.7152*g+.0722*b
function inside(poly,x,y){
  let c=false
  for(let i=0,j=poly.length-1;i<poly.length;j=i++){
    const a=poly[i],b=poly[j]
    if((a.y>y)!==(b.y>y)&&x<(b.x-a.x)*(y-a.y)/(b.y-a.y)+a.x)c=!c
  }
  return c
}
function frame(pixels){
  const {width,height}=pixels,ratio=width/height,s=pixels.reverse?-1:1
  return {
    toX:u=>s*((u+.5)/width-.5)*ratio,toY:v=>.5-(v+.5)/height,
    toU:x=>Math.floor((.5+s*x/ratio)*width),toV:y=>Math.floor((.5-y)*height)
  }
}

// White patch from the sclera: pixels inside each eye contour and outside the
// iris, brightest half (lashes, lids and shadow are darker). Gains map the
// measured white to SCLERA at the same luminance.
export function scleraWhite(pixels,points){
  const {data,width,height}=pixels,f=frame(pixels)
  const samples=[]
  for(const {contour,iris} of eyes){
    const poly=contour.map(i=>points[i])
    if(poly.some(p=>!p))continue
    const c=points[iris[0]],e=points[iris[1]]
    const r=c&&e?Math.hypot(c.x-e.x,c.y-e.y)*1.15:0
    const xs=poly.map(p=>p.x),ys=poly.map(p=>p.y)
    const us=[f.toU(Math.min(...xs)),f.toU(Math.max(...xs))].sort((a,b)=>a-b)
    for(let v=Math.max(0,f.toV(Math.max(...ys)));v<=Math.min(height-1,f.toV(Math.min(...ys)));v++)
      for(let u=Math.max(0,us[0]);u<=Math.min(width-1,us[1]);u++){
        const x=f.toX(u),y=f.toY(v)
        if(!inside(poly,x,y)||c&&Math.hypot(x-c.x,y-c.y)<r)continue
        const k=4*(v*width+u)
        samples.push([data[k],data[k+1],data[k+2]])
      }
  }
  if(samples.length<MIN_SCLERA)return null
  samples.sort((a,b)=>lum(...b)-lum(...a))
  const top=samples.slice(0,Math.ceil(samples.length/2))
  const rgb=[0,1,2].map(i=>top.reduce((n,s)=>n+s[i],0)/top.length)
  const L=lum(...rgb),want=lum(...SCLERA)
  const gains=rgb.map((v,i)=>Math.max(GAIN_LIMIT[0],Math.min(GAIN_LIMIT[1],SCLERA[i]/want*L/Math.max(1,v))))
  return {rgb:rgb.map(v=>+v.toFixed(1)),gains:gains.map(g=>+g.toFixed(3)),samples:samples.length}
}

export function balance(pixels,gains){
  const data=new Uint8ClampedArray(pixels.data.length)
  for(let i=0;i<data.length;i+=4){
    data[i]=pixels.data[i]*gains[0];data[i+1]=pixels.data[i+1]*gains[1];data[i+2]=pixels.data[i+2]*gains[2];data[i+3]=pixels.data[i+3]
  }
  return {...pixels,data}
}
