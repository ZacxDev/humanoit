// Node module hook for tests: resolve Vite `?url` asset imports to their file
// path string, and side-effect CSS imports to an empty module, so browser
// modules that import a WASM URL or a stylesheet can load under node --test.
export async function resolve(specifier,context,next){
  if(specifier.endsWith('?url')){
    const {url}=await next(specifier.slice(0,-4),context)
    return {url:url+'?url',shortCircuit:true,format:'module'}
  }
  return next(specifier,context)
}
export async function load(url,context,next){
  if(url.endsWith('.css'))return {format:'module',shortCircuit:true,source:''}
  if(url.endsWith('?url'))return {format:'module',shortCircuit:true,source:'export default '+JSON.stringify(url.slice(0,-4))}
  return next(url,context)
}
