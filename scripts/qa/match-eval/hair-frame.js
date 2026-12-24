// Remap the 640×768 face camera to 960×1440. Leave 2.3 eye spans
// above the eyes and up to 7.7 below. Same framing for both drafts.
export function reviewFrame(span,x,y,height=10){
  if(!(span>0))throw Error('Missing eye span')
  const sy=2/(height*span),sx=sy*1.25
  return {sx,sy,tx:x?-sx*x:0,ty:1-4.6/height-sy*y}
}
