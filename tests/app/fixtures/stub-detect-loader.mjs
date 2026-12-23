// Node module hook for tests: fit-iris.js's detector (auto-align/detect.js,
// MediaPipe in a browser) is replaced by globalThis.stubDetect, so the
// probe-driven steps can run under node --test on canned detections.
const STUB='data:text/javascript,export const detect=(...a)=>globalThis.stubDetect(...a)'
export async function resolve(specifier,context,next){
  if(specifier==='./detect.js'&&context.parentURL?.endsWith('/auto-align/fit-iris.js'))return {url:STUB,shortCircuit:true}
  return next(specifier,context)
}
