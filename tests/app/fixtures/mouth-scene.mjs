// For the mouth-state tests (match-image-mouth-state, -mouth-recheck). A synthetic 200x200 mouth: corners (50,100) and (150,100), outer lip from
// y 80 (point 0) to y 124 (point 17). Bands of colour by pixel row; a stand-in
// parser returns the class of the nearest of four colours, so these tests
// cover the sampling and profiles, not the network (mouth-parser tests).
export const W=200,H=200
const OUTER=[61,185,40,39,37,0,267,269,270,409,291,375,321,405,314,17,84,181,91,146]
const INNER=[78,191,80,81,82,13,312,311,310,415,308,324,318,402,317,14,87,178,88,95]
export const SKIN=[222,172,150],LIP=[176,82,92],TEETH=[244,242,236],DARK=[38,18,22]
export const parse=(rgba,size)=>{
  const out=new Uint8Array(size*size),ref=[[SKIN,1],[LIP,6],[TEETH,7],[DARK,0]]
  for(let i=0;i<size*size;i++){
    let best=0,bd=Infinity
    for(const [c,k] of ref){const d=(rgba[4*i]-c[0])**2+(rgba[4*i+1]-c[1])**2+(rgba[4*i+2]-c[2])**2;if(d<bd){bd=d;best=k}}
    out[i]=best
  }
  return out
}
export function scene(bands,{top=80,bottom=124,inner=[100,100]}={}){
  const data=new Uint8ClampedArray(W*H*4)
  const inLips=(x,y)=>{const t=(x-100)/50;if(Math.abs(t)>=1)return false;const h=1-t*t;return y>=100-(100-top)*h&&y<=100+(bottom-100)*h}
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
    let c=inLips(x,y)?LIP:SKIN
    for(const [y0,y1,col] of bands)if(inLips(x,y)&&y>=y0&&y<y1)c=col
    data.set([...c,255],4*(y*W+x))
  }
  // Detector points (image heights about the centre, y up).
  const pt=(x,y)=>({x:(x-W/2)/H,y:.5-y/H,confidence:1})
  const points=[]
  const edge=(x,h,half=50)=>{const t=(x-100)/half;return 100+h*(1-t*t)}
  // Outer contour: 61 .. 291 along the upper lip edge, back along the lower.
  OUTER.forEach((k,i)=>{const x=i<=10?50+10*i:150-10*(i-10);points[k]=pt(x,i<=10?edge(x,top-100):edge(x,bottom-100))})
  // Inner contour: corners at x 55 and 145, from y inner[0] down to inner[1].
  INNER.forEach((k,i)=>{const x=i<=10?55+9*i:145-9*(i-10);points[k]=pt(x,i<=10?edge(x,inner[0]-100,45):edge(x,inner[1]-100,45))})
  points[0]=pt(100,top);points[17]=pt(100,bottom);points[61]=pt(50,100);points[291]=pt(150,100)
  // The crop is square around the landmarks: give it a face-sized frame.
  points[10]=pt(100,20);points[152]=pt(100,180);points[234]=pt(20,100);points[454]=pt(180,100)
  return {pixels:{data,width:W,height:H},points}
}
