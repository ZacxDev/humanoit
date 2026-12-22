// Mouth state read by a small learned classifier (closed, upper teeth, lip
// bite, open), trained only on synthetic renders of the app's own characters
// (rig recipe labels) and checked on real photos. The hand-built photo rules
// (mouth-state.js readsAsBite and its filters) did not carry from the photos
// they were tuned on to new ones; a bite shows as the upper incisors resting
// on a tucked lower lip, which the parser's single teeth/lips classes cannot
// separate from an upper-teeth smile.
//
// Input: a landmark-normalised mouth crop. The frame's x axis runs along the
// mouth corners (MediaPipe 61 -> 291), y perpendicular to it, pointing down;
// the centre is the corners' midpoint moved along y to halfway between the
// top of the upper lip (0) and the bottom of the lower lip (17); the square
// side is FIELD corner spans. The same function crops the photo, the probe
// renders and the synthetic training renders, from the detector's `photo`
// and `points` (detect.js).
export const STATES=['closed','upper','bite','open']
export const FIELD=1.6,SIZE=96

const toPixel=pixels=>{
  const {width,height}=pixels,ratio=width/height,sign=pixels.reverse?-1:1
  return p=>[(.5+sign*p.x/ratio)*width-.5,(.5-p.y)*height-.5]
}

// pixels: {data, width, height, reverse?} RGBA top-down. Returns a
// Float32Array(3*size*size), planar RGB in [0, 1] (NCHW without N), or null
// without the landmarks. Each output pixel averages k x k bilinear samples,
// k = ceil(source pixels per output pixel), so large photos do not alias.
export function mouthCrop(pixels,points,{size=SIZE,field=FIELD}={}){
  if(!pixels?.data||![0,17,61,291].every(i=>points?.[i]))return null
  const at=toPixel(pixels),P=i=>at(points[i])
  const [ax,ay]=P(61),[bx,by]=P(291)
  const span=Math.hypot(bx-ax,by-ay)
  if(!(span>2))return null
  const ex=[(bx-ax)/span,(by-ay)/span],ey=[-ex[1],ex[0]]
  const mx=(ax+bx)/2,my=(ay+by)/2
  const down=([x,y])=>(x-mx)*ey[0]+(y-my)*ey[1]
  const d=(down(P(0))+down(P(17)))/2
  const cx=mx+d*ey[0],cy=my+d*ey[1]
  const step=field*span/size,k=Math.max(1,Math.ceil(step-1e-9))
  const {data,width,height}=pixels,n=size*size,out=new Float32Array(3*n)
  const rgb=[0,0,0]
  const sample=(fx,fy)=>{
    fx=Math.max(0,Math.min(width-1,fx));fy=Math.max(0,Math.min(height-1,fy))
    const ix=Math.min(width-2,Math.floor(fx)),iy=Math.min(height-2,Math.floor(fy)),u=fx-ix,v=fy-iy
    const i00=4*(iy*width+ix),i01=i00+4,i10=i00+4*width,i11=i10+4
    for(let c=0;c<3;c++)rgb[c]+=(1-v)*((1-u)*data[i00+c]+u*data[i01+c])+v*((1-u)*data[i10+c]+u*data[i11+c])
  }
  for(let j=0;j<size;j++)for(let i=0;i<size;i++){
    rgb[0]=rgb[1]=rgb[2]=0
    for(let b=0;b<k;b++)for(let a=0;a<k;a++){
      // Offsets in output pixels from the crop centre.
      const s=(i+(a+.5)/k-size/2)*step,t=(j+(b+.5)/k-size/2)*step
      sample(cx+s*ex[0]+t*ey[0],cy+s*ex[1]+t*ey[1])
    }
    const p=j*size+i,w=255*k*k
    out[p]=rgb[0]/w;out[n+p]=rgb[1]/w;out[2*n+p]=rgb[2]/w
  }
  return out
}
