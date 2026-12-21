// Crop framing for the nose fit's networks: 3 x 3 affine matrices taking source-image corner coordinates to the
// 256 px network input (ports of feat/nose-synth scripts/synth/train/data.py crop_matrix, nose_frame, frame_matrix).
import {POINTS} from './points.js'

export const SIZE=256
export const FILL=0.7       // stage 1: the points' bounding box fills this share of the crop side
export const NOSE_SIDE=1.45 // stages 2 and 3: crop side in outer-canthus distances

// Square crop centred on (cx, cy), `side` wide, axis-aligned.
export function cropMatrix(cx,cy,side,size=SIZE){
  const k=size/side
  return [[k,0,size/2-k*cx],[0,k,size/2-k*cy],[0,0,1]]
}

// Square crop centred on (cx, cy), `side` wide, rotated by -angle so a line at `angle` becomes horizontal.
export function frameMatrix(cx,cy,side,angle,size=SIZE){
  const k=size/side,c=Math.cos(angle),s=Math.sin(angle)
  const a=k*c,b=k*s
  return [[a,b,size/2-(a*cx+b*cy)],[-b,a,size/2-(-b*cx+a*cy)],[0,0,1]]
}

// Stage 2 ('nose': midpoint of nasion and subnasale) or stage 3 ('chin': the chin vertex) framing from points
// ([x, y] indexed like the network output): centre, side = NOSE_SIDE x outer-canthus distance, de-rolled.
export function noseFrame(p,centre='nose'){
  let c
  if(centre==='chin')c=p[POINTS.chin]
  else if(centre==='nose')c=[(p[POINTS.nasion][0]+p[POINTS.base][0])/2,(p[POINTS.nasion][1]+p[POINTS.base][1])/2]
  else throw Error('centre must be nose or chin')
  const v=[p[POINTS.ex[0]][0]-p[POINTS.ex[1]][0],p[POINTS.ex[0]][1]-p[POINTS.ex[1]][1]]
  return {cx:c[0],cy:c[1],side:NOSE_SIDE*Math.hypot(v[0],v[1]),angle:Math.atan2(v[1],v[0])}
}

export function noseMatrix(p,centre='nose',size=SIZE){
  const f=noseFrame(p,centre)
  return frameMatrix(f.cx,f.cy,f.side,f.angle,size)
}

// Stage 1 framing from a set of points: their bounding box fills FILL of a square crop.
export function boxMatrix(points,size=SIZE){
  let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity
  for(const [x,y] of points){x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y)}
  return cropMatrix((x0+x1)/2,(y0+y1)/2,Math.max(x1-x0,y1-y0)/FILL,size)
}

export function apply(M,[x,y]){
  return [M[0][0]*x+M[0][1]*y+M[0][2],M[1][0]*x+M[1][1]*y+M[1][2]]
}

export function invert(M){
  const [[a,b,c],[d,e,f]]=M,det=a*e-b*d
  if(!det)throw Error('singular crop matrix')
  return [[e/det,-b/det,(b*f-c*e)/det],[-d/det,a/det,(c*d-a*f)/det],[0,0,1]]
}

// Uniform scale of a similarity matrix (source px -> crop px).
export const scaleOf=M=>Math.sqrt(Math.abs(M[0][0]*M[1][1]-M[0][1]*M[1][0]))
