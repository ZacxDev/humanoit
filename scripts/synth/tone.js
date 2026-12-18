// Photographic image formation for synthetic renders: exposure metering on
// the face, a filmic tone curve, sRGB encoding, and write-time camera
// augmentation (vignette, blur, sensor noise, colour jitter).
//
// Pure (no three.js, no DOM): runs in the generator page and in Node tests.
// Images are linear-light Float32Array RGBA, row 0 = top, unless noted.
// None of these operations moves pixels: blur is a symmetric kernel and
// vignetting is a gain, so the vertex labels stay exact.

// sRGB transfer (IEC 61966-2-1).
export function srgbEncode(x){
  return x<=.0031308?12.92*x:1.055*Math.pow(x,1/2.4)-.055
}
export function srgbDecode(v){
  return v<=.04045?v/12.92:Math.pow((v+.055)/1.055,2.4)
}

// Filmic curve: Narkowicz's ACES fit with its 0.6 input scale. Monotonic,
// f(0)=0, toe below ~0.1, shoulder that approaches 1 only for inputs far
// above 1, so a face metered to mid-tones cannot clip and highlights roll
// off instead of hard-clipping. Output is clamped to [0, 1].
export function filmic(x){
  x=Math.max(0,x)*.6
  const y=(x*(2.51*x+.03))/(x*(2.43*x+.59)+.14)
  return y<0?0:y>1?1:y
}

// Linear-light luminance (Rec. 709 primaries).
export const luminance=(r,g,b)=>.2126*r+.7152*g+.0722*b

// Display L* of a neutral grey of linear scene value v after exposure 1,
// the tone curve and sRGB encoding (no 8-bit rounding).
export function displayLightness(v){
  const Y=srgbDecode(srgbEncode(filmic(v)))
  const f=Y>216/24389?Math.cbrt(Y):(24389/27*Y+16)/116
  return 116*f-16
}

// Scene value whose displayed L* is `L` (bisection; displayLightness is
// monotonic). L at or above the curve's ceiling returns the upper bound.
export function sceneValueForLightness(L,hi=64){
  let a=0,b=hi
  for(let i=0;i<60;i++){const m=(a+b)/2;if(displayLightness(m)<L)a=m;else b=m}
  return (a+b)/2
}

// Target display L* of a face from the L* of its skin-tone colour: photos
// compress skin lightness (face-metering cameras lift dark faces and hold
// fair ones below white), so the target is affine with slope < 1. The
// defaults put the palette's fairest tone (L* 87) at ~76 and its deepest
// (L* 20) at ~39.
export function targetSkinLightness(skinL,{slope=.55,offset=28}={}){
  return offset+slope*skinL
}

// Exposure that brings the rendered face (median linear luminance faceY
// over visible skin) to the target display lightness for its skin tone,
// then offsets it by `ev` stops (the photographer's exposure error).
export function meterExposure(faceY,skinL,{ev=0,slope,offset}={}){
  if(!(faceY>0))return 2**ev
  return sceneValueForLightness(targetSkinLightness(skinL,{slope,offset}))/faceY*2**ev
}

// Tone one linear RGB triple to 8-bit sRGB with exposure, white balance
// gains and saturation (1 = unchanged, applied in display space).
export function tonePixel(r,g,b,exposure,wb=[1,1,1],saturation=1,out=[0,0,0]){
  let R=srgbEncode(filmic(r*exposure*wb[0])),G=srgbEncode(filmic(g*exposure*wb[1])),B=srgbEncode(filmic(b*exposure*wb[2]))
  if(saturation!==1){
    const l=.299*R+.587*G+.114*B
    R=l+(R-l)*saturation;G=l+(G-l)*saturation;B=l+(B-l)*saturation
  }
  out[0]=Math.round(255*Math.min(1,Math.max(0,R)))
  out[1]=Math.round(255*Math.min(1,Math.max(0,G)))
  out[2]=Math.round(255*Math.min(1,Math.max(0,B)))
  return out
}

// Whole image: linear Float32 RGBA -> Uint8ClampedArray RGBA (alpha 255).
export function toneImage(linear,width,height,{exposure=1,wb=[1,1,1],saturation=1}={}){
  const out=new Uint8ClampedArray(4*width*height),px=[0,0,0]
  for(let i=0;i<width*height;i++){
    tonePixel(linear[4*i],linear[4*i+1],linear[4*i+2],exposure,wb,saturation,px)
    out[4*i]=px[0];out[4*i+1]=px[1];out[4*i+2]=px[2];out[4*i+3]=255
  }
  return out
}

// Radial falloff gain: 1 at the centre, 1 - strength at the corners
// (cos^4-like, smooth). Multiplies RGB in place.
export function vignette(linear,width,height,strength){
  if(!strength)return linear
  const cx=width/2,cy=height/2,r2=cx*cx+cy*cy
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const d=((x+.5-cx)**2+(y+.5-cy)**2)/r2
    const g=1-strength*d*d*(3-2*d)
    const k=4*(y*width+x)
    linear[k]*=g;linear[k+1]*=g;linear[k+2]*=g
  }
  return linear
}

// Separable Gaussian blur of RGB (alpha untouched), clamp-to-edge. The
// kernel is symmetric, so a blurred point stays centred where it was.
export function gaussianBlur(linear,width,height,sigma){
  if(!(sigma>0))return linear
  const radius=Math.max(1,Math.ceil(3*sigma)),kernel=new Float32Array(2*radius+1)
  let sum=0
  for(let i=-radius;i<=radius;i++)sum+=kernel[i+radius]=Math.exp(-i*i/(2*sigma*sigma))
  for(let i=0;i<kernel.length;i++)kernel[i]/=sum
  const tmp=new Float32Array(linear.length)
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    let r=0,g=0,b=0
    for(let i=-radius;i<=radius;i++){
      const u=Math.min(width-1,Math.max(0,x+i)),k=4*(y*width+u),w=kernel[i+radius]
      r+=w*linear[k];g+=w*linear[k+1];b+=w*linear[k+2]
    }
    const k=4*(y*width+x);tmp[k]=r;tmp[k+1]=g;tmp[k+2]=b
  }
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    let r=0,g=0,b=0
    for(let i=-radius;i<=radius;i++){
      const v=Math.min(height-1,Math.max(0,y+i)),k=4*(v*width+x),w=kernel[i+radius]
      r+=w*tmp[k];g+=w*tmp[k+1];b+=w*tmp[k+2]
    }
    const k=4*(y*width+x);linear[k]=r;linear[k+1]=g;linear[k+2]=b
  }
  return linear
}

// mulberry32 (as sample.js), for the noise table.
function rngTable(seed){
  let a=seed>>>0
  return ()=>{a=(a+0x6D2B79F5)>>>0;let t=a;t=Math.imul(t^t>>>15,t|1);t^=t+Math.imul(t^t>>>7,t|61);return ((t^t>>>14)>>>0)/4294967296}
}

// Standard normal from a uniform generator (Box-Muller).
export function gauss(r){
  const u=Math.max(1e-12,r())
  return Math.sqrt(-2*Math.log(u))*Math.cos(2*Math.PI*r())
}

// Sensor noise on the exposed signal: per-channel shot noise (variance
// proportional to the signal, `shot`) plus read noise (`read`, a standard
// deviation), and a luma-correlated share `luma` in [0, 1]. Values are in
// exposed linear units, so the image is scaled by `exposure` first and the
// noise added before the tone curve, as on a real sensor.
let normals
export function sensorNoise(linear,width,height,{exposure=1,shot=0,read=0,luma=.5},r){
  if(!shot&&!read)return linear
  // A fixed table of 65536 standard normals, read from a random offset with
  // a random odd stride: cheap, and still a different pattern per image.
  if(!normals){const t=rngTable(0x9e3779b9);normals=new Float32Array(65536);for(let i=0;i<65536;i++)normals[i]=gauss(t)}
  let at=Math.floor(r()*65536)
  const stride=1+2*Math.floor(r()*30000),next=()=>normals[(at=(at+stride)&65535)]
  const q=Math.sqrt(1-luma*luma)
  for(let i=0;i<width*height;i++){
    const k=4*i,common=next()
    for(let c=0;c<3;c++){
      const s=Math.max(0,linear[k+c]*exposure)
      const sd=Math.sqrt(shot*s+read*read)
      const n=luma*common+q*next()
      linear[k+c]=Math.max(0,s+sd*n)/exposure
    }
  }
  return linear
}

// CIELAB L* of an 8-bit sRGB colour (D65).
export function lightness(r,g,b){
  const Y=luminance(srgbDecode(r/255),srgbDecode(g/255),srgbDecode(b/255))
  const f=Y>216/24389?Math.cbrt(Y):(24389/27*Y+16)/116
  return 116*f-16
}

// Skin measure over 8-bit RGBA pixels at the given integer positions
// (row 0 = top): median L* and the share of pixels that are clipped
// (max channel >= `clip`). A face counts as clipped when that share
// exceeds `share` (see /tmp/hd-nose-synth/p1-criteria.md).
export function skinStats(rgba,width,points,{clip=250,share=.1}={}){
  const L=[]
  let clipped=0
  for(const [x,y] of points){
    const k=4*(y*width+x),r=rgba[k],g=rgba[k+1],b=rgba[k+2]
    L.push(lightness(r,g,b))
    if(Math.max(r,g,b)>=clip)clipped++
  }
  if(!L.length)return {n:0,L:null,clippedShare:null,clipped:null}
  L.sort((a,b)=>a-b)
  const clippedShare=clipped/L.length
  return {n:L.length,L:+L[L.length>>1].toFixed(2),clippedShare:+clippedShare.toFixed(4),clipped:clippedShare>share}
}

// Half-float (IEEE 754 binary16) to float lookup table, for reading back a
// HalfFloatType render target as Uint16.
export function halfTable(){
  const t=new Float32Array(65536)
  for(let h=0;h<65536;h++){
    const s=h&0x8000?-1:1,e=(h>>10)&31,m=h&1023
    t[h]=e===0?s*m*2**-24:e===31?(m?NaN:s*Infinity):s*(1+m/1024)*2**(e-15)
  }
  return t
}
