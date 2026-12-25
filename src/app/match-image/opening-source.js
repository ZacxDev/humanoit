import {seam} from './seam.js'
import {mouthSpan} from '../auto-align/eye-open.js'

const CROP=1.35
// pixels: {data, width, height, reverse?} RGBA top-down, as a face detection's
// `photo` (detect.js); points in that detection's frame.
const toPixel=pixels=>{
  const {width,height}=pixels,ratio=width/height,sign=pixels.reverse?-1:1
  return p=>[(.5+sign*p.x/ratio)*width-.5,(.5-p.y)*height-.5]
}

// A size x size RGBA crop, square around the landmarks' bounding box widened
// by CROP (bilinear), and the map from pixel coordinates into it.
export function faceCrop(pixels,points,size){
  const at=toPixel(pixels),xy=points.filter(Boolean).map(at)
  const xs=xy.map(p=>p[0]),ys=xy.map(p=>p[1])
  const cx=(Math.min(...xs)+Math.max(...xs))/2,cy=(Math.min(...ys)+Math.max(...ys))/2
  const side=CROP*Math.max(Math.max(...xs)-Math.min(...xs),Math.max(...ys)-Math.min(...ys))
  const x0=cx-side/2,y0=cy-side/2,k=side/size
  const {data,width,height}=pixels,rgba=new Uint8ClampedArray(size*size*4)
  for(let j=0;j<size;j++)for(let i=0;i<size;i++){
    const fx=Math.max(0,Math.min(width-1,x0+(i+.5)*k-.5)),fy=Math.max(0,Math.min(height-1,y0+(j+.5)*k-.5))
    const ix=Math.min(width-2,Math.floor(fx)),iy=Math.min(height-2,Math.floor(fy)),ax=fx-ix,ay=fy-iy
    for(let c=0;c<3;c++){
      const v=(1-ay)*((1-ax)*data[4*(iy*width+ix)+c]+ax*data[4*(iy*width+ix+1)+c])+ay*((1-ax)*data[4*((iy+1)*width+ix)+c]+ax*data[4*((iy+1)*width+ix+1)+c])
      rgba[4*(j*size+i)+c]=v
    }
    rgba[4*(j*size+i)+3]=255
  }
  return {rgba,size,toCrop:([x,y])=>[(x-x0)/k-.5,(y-y0)/k-.5]}
}

// Keep just the local parser crop and measurements for this transient offer.
// Never attach pixels to project state, history, or match results.
export function openingSource(face){
  const read=seam(face),width=mouthSpan(face?.points)
  if(!read||!width||!face.photo?.data||!read.gaps.every(Number.isFinite)||Math.max(...read.gaps)<=.02)return null
  const {points,photo,retry}=face
  const {rgba,toCrop}=faceCrop(photo,points,384)
  const point=i=>toCrop(toPixel(photo)(points[i]))
  return {...read,width,rgba,a:point(retry?291:61),b:point(retry?61:291)}
}
