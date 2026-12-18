// sRGB (0-255) <-> CIELAB, D65, with the exact CIE constants (216/24389,
// 24389/27) and the 7-digit sRGB matrix and its inverse. The one converter
// the app uses (hair colour, skin hue floor). The eval harness keeps its own
// copy (scripts/qa/match-eval/measures.js lab()) on purpose: the judge stays
// independent of the code it judges. It is numerically identical.
// sRGB level (0-255) to linear light (0-1), and back (unclamped).
export const lin=c=>(c/=255)<=.04045?c/12.92:((c+.055)/1.055)**2.4
export const gam=v=>255*(v<=.0031308?12.92*v:1.055*v**(1/2.4)-.055)
const W=[.95047,1,1.08883],E=216/24389,K=24389/27
const f=t=>t>E?Math.cbrt(t):(K*t+16)/116
const fi=t=>t**3>E?t**3:(116*t-16)/K
const clamp=(v,lo,hi)=>Math.min(hi,Math.max(lo,v))
export function toLab([r,g,b]){
  const R=lin(r),G=lin(g),B=lin(b)
  const x=f((.4124564*R+.3575761*G+.1804375*B)/W[0]),y=f(.2126729*R+.7151522*G+.0721750*B),
    z=f((.0193339*R+.1191920*G+.9503041*B)/W[2])
  return [116*y-16,500*(x-y),200*(y-z)]
}
// Inverse of toLab; out-of-gamut colours are clipped per channel to 0-255.
export function fromLab([L,a,b]){
  const fy=(L+16)/116,[x,y,z]=[fy+a/500,fy,fy-b/200].map((t,i)=>W[i]*fi(t))
  return [3.2404542*x-1.5371385*y-.4985314*z,-.9692660*x+1.8760108*y+.0415560*z,.0556434*x-.2040259*y+1.0572252*z]
    .map(v=>clamp(gam(clamp(v,0,1)),0,255))
}
