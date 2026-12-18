// Synthetic-render labels: exact pixel positions of rig vertices.
//
// Pure math, no three.js and no DOM, so the same code runs in the generator
// page and in the unit test. Matrices are column-major 16-element arrays, as
// three.js Matrix4.elements.
//
// Pixel convention: continuous image coordinates with the origin at the
// top-left corner of the top-left pixel, x to the right and y down. Pixel
// (i, j) covers [i, i+1) x [j, j+1), so its centre is (i+.5, j+.5). This is
// the convention of OpenCV's subpixel landmarks plus 0.5.

// out = a * b (column-major 4x4).
export function multiply(a,b,out=new Array(16)){
  const r=new Array(16)
  for(let c=0;c<4;c++)for(let row=0;row<4;row++){
    let s=0
    for(let k=0;k<4;k++)s+=a[4*k+row]*b[4*c+k]
    r[4*c+row]=s
  }
  for(let i=0;i<16;i++)out[i]=r[i]
  return out
}

// Project vertex `ids` of a flat xyz array through `model` (object to world)
// and `viewProjection` (projectionMatrix * matrixWorldInverse of the camera).
// Returns per id [x, y, ndcZ, w]: pixel coordinates (see above), the NDC depth
// in [-1, 1] (the value the depth buffer stores, before the [0, 1] remap) and
// the clip w (the positive distance along the view axis for a perspective
// camera). A vertex behind the camera has w <= 0.
export function projectVertices(positions,ids,model,viewProjection,width,height){
  const m=multiply(viewProjection,model)
  const out=new Float64Array(4*ids.length)
  for(let n=0;n<ids.length;n++){
    const k=3*ids[n],x=positions[k],y=positions[k+1],z=positions[k+2]
    const cx=m[0]*x+m[4]*y+m[8]*z+m[12]
    const cy=m[1]*x+m[5]*y+m[9]*z+m[13]
    const cz=m[2]*x+m[6]*y+m[10]*z+m[14]
    const cw=m[3]*x+m[7]*y+m[11]*z+m[15]
    out[4*n]=(cx/cw+1)*.5*width
    out[4*n+1]=(1-cy/cw)*.5*height
    out[4*n+2]=cz/cw
    out[4*n+3]=cw
  }
  return out
}

// Linear view depth (metres along the view axis) from a [0, 1] depth-buffer
// value of a perspective camera with the given near and far planes.
export function viewDepth(buffer,near,far){
  const ndc=2*buffer-1
  return 2*near*far/(far+near-ndc*(far-near))
}

// Visibility of projected labels against a depth image (row 0 = top), as
// written by the generator's skin-only depth pass. `depth(x, y)` returns the
// [0, 1] buffer value at integer pixel (x, y), or 1 where nothing was drawn.
// Per label: 2 = visible (the drawn surface at the label's own pixel is
// within `tolerance` metres of the vertex depth), 1 = contour (not at its own
// pixel, but at one of the 8 neighbours the drawn surface is no nearer than
// the vertex minus `tolerance`: a vertex on a silhouette, or beside a nearer
// feature such as the far nostril wing behind the tip), 0 = hidden or outside
// the image. A contour label's position is exact but its pixel is ambiguous.
export function visibility(labels,depth,width,height,near,far,tolerance=.002){
  const n=labels.length/4,out=new Uint8Array(n)
  for(let i=0;i<n;i++){
    const x=labels[4*i],y=labels[4*i+1],w=labels[4*i+3]
    if(!(w>0)||x<0||y<0||x>=width||y>=height)continue
    const px=Math.floor(x),py=Math.floor(y)
    const own=depth(px,py)
    if(own<1&&Math.abs(viewDepth(own,near,far)-w)<=tolerance){out[i]=2;continue}
    for(let dy=-1;dy<=1&&!out[i];dy++)for(let dx=-1;dx<=1;dx++){
      const u=px+dx,v=py+dy
      if(u<0||v<0||u>=width||v>=height)continue
      const d=depth(u,v)
      if(d<1&&w<=viewDepth(d,near,far)+tolerance){out[i]=1;break}
    }
  }
  return out
}

// Signed depth residual (metres) at a label's own pixel: drawn surface depth
// minus the vertex's view depth. Zero means the label sits exactly on the
// rendered surface; a label that is off by pixels on a sloped surface or
// projected onto the wrong feature gives a large residual. NaN where the
// pixel is outside the image or empty.
export function depthResidual(labels,i,depth,width,height,near,far){
  const x=labels[4*i],y=labels[4*i+1],w=labels[4*i+3]
  if(!(w>0)||x<0||y<0||x>=width||y>=height)return NaN
  const d=depth(Math.floor(x),Math.floor(y))
  return d<1?viewDepth(d,near,far)-w:NaN
}
