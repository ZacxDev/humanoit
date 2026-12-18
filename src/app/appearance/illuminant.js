import {lin,gam,toLab,fromLab} from '../../math/cielab.js'

// The photo's light, so a coloured cast is not matched as skin colour (a teen
// in blue shade read hue 10°, a mauve render). Pure.
//
// Estimator: grey edge (Minkowski p=6 over the per-channel gradient in linear
// light; van de Weijer, Gevers & Gijsenij 2007), over the whole photo, edges
// touching a clipped pixel skipped. Of grey edge, shades of grey (p=6), white
// patch (99%) and grey world, it scattered least over the derivation photos
// (median distance from their own median, a*b* of a grey at L* 70: 3.1 vs
// 4.1, 5.3, 7.0), by a rule written before any judged face was looked at.
const P=6
export function greyEdge({data,width:w,height:h}){
  const L=new Float32Array(256)
  for(let i=0;i<256;i++)L[i]=lin(i)
  const sum=[0,0,0]
  let n=0
  const clipped=i=>Math.max(data[i],data[i+1],data[i+2])>=250
  for(let y=0;y+1<h;y++)for(let x=0;x+1<w;x++){
    const i=(y*w+x)*4,r=i+4,d=i+w*4
    if(clipped(i)||clipped(r)||clipped(d))continue
    for(let k=0;k<3;k++){
      const gx=L[data[r+k]]-L[data[i+k]],gy=L[data[d+k]]-L[data[i+k]]
      sum[k]+=(gx*gx+gy*gy)**(P/2)
    }
    n++
  }
  if(!n||sum.some(v=>!(v>0)))return null
  return sum.map(v=>(v/n)**(1/P))
}

// A light's colour as CIELAB a*, b* of a grey it lights to L* 70.
const Y=([r,g,b])=>.2126729*r+.7151522*g+.0721750*b
const Y70=((70+16)/116)**3
export function castOf(e){
  const s=Y70/Y(e)
  return toLab(e.map(v=>gam(v*s))).slice(1)
}

// Ordinary light: the box (per-axis min..max) of the 10 derivation photos'
// estimates, read by this code on the page's own photo (bursche a* 1.20 ..
// redelf 12.00; n_ascalon b* -6.14 .. redelf 24.58), rounded outward at the
// 3rd decimal only. Only the part of a photo's light outside it is a cast.
// No judged face was used.
export const ORDINARY_LIGHT={a:[1.195,12.001],b:[-6.138,24.582]}

// Per-channel linear gains taking the photo's light to the nearest ordinary
// light (von Kries), or null when the light is ordinary (nothing changes).
// Both lights are compared at the same luminance, so a grey keeps its L*.
export function castGains(e,box=ORDINARY_LIGHT){
  if(!e)return null
  const [a,b]=castOf(e),clampTo=(v,[lo,hi])=>Math.min(hi,Math.max(lo,v))
  const to=[clampTo(a,box.a),clampTo(b,box.b)]
  if(to[0]===a&&to[1]===b)return null
  const s=Y70/Y(e),target=fromLab([70,...to]).map(lin)
  return target.map((v,k)=>v/(e[k]*s))
}
export const balance=(rgb,gains)=>rgb&&gains?rgb.map((v,k)=>Math.min(255,Math.max(0,gam(lin(v)*gains[k])))):rgb
