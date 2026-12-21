// The network input for a crop: the source image resampled through a 3 x 3 crop matrix (source corner coordinates
// -> size x size), bilinear, zeros outside, exactly as the training code's warp_batch (torch affine_grid +
// grid_sample, align_corners=False): output pixel (j, i) is the source point M^-1 (j + 0.5, i + 0.5), sampled at
// pixel index (x - 0.5, y - 0.5).
import {invert,SIZE} from './frame.js'

// rgba: Uint8ClampedArray/Uint8Array, row 0 = top, w x h. Returns Float32Array [3, size, size] in [0, 1].
export function warpCrop(rgba,w,h,M,size=SIZE){
  const Mi=invert(M),out=new Float32Array(3*size*size),plane=size*size
  const px=(x,y,c)=>x<0||y<0||x>=w||y>=h?0:rgba[4*(y*w+x)+c]
  for(let i=0;i<size;i++)for(let j=0;j<size;j++){
    const u=j+.5,v=i+.5
    const x=Mi[0][0]*u+Mi[0][1]*v+Mi[0][2]-.5,y=Mi[1][0]*u+Mi[1][1]*v+Mi[1][2]-.5
    const x0=Math.floor(x),y0=Math.floor(y),fx=x-x0,fy=y-y0
    const w00=(1-fx)*(1-fy),w10=fx*(1-fy),w01=(1-fx)*fy,w11=fx*fy
    for(let c=0;c<3;c++){
      const s=w00*px(x0,y0,c)+w10*px(x0+1,y0,c)+w01*px(x0,y0+1,c)+w11*px(x0+1,y0+1,c)
      out[c*plane+i*size+j]=s/255
    }
  }
  return out
}
