import {test} from 'node:test'
import assert from 'node:assert/strict'
import * as L from '../../src/app/appearance/illuminant.js'
import {lin,fromLab,toLab} from '../../src/math/cielab.js'

const close=(got,want,tol,msg)=>{assert.equal(got.length,want.length,msg);got.forEach((v,i)=>assert.ok(Math.abs(v-want[i])<=tol,`${msg}: ${got} vs ${want}`))}
// RGBA image from a per-pixel colour function.
const image=(w,h,f)=>{const data=new Uint8ClampedArray(w*h*4);for(let y=0;y<h;y++)for(let x=0;x<w;x++){const c=f(x,y),i=(y*w+x)*4;data.set([...c,255],i)}return {width:w,height:h,data}}
// A light of a given cast: linear RGB of a grey it lights to CIELAB (70, a, b), scaled.
const light=(a,b,s=1)=>fromLab([70,a,b]).map(v=>lin(v)*s)

test('grey edge: the Minkowski-6 mean of the per-channel linear gradient; edges touching a clipped pixel are skipped',()=>{
  // Vertical stripes [200,150,100] / [100,80,60]: every pixel's gradient is the linear step, so the
  // mean is the step itself: lin(200)-lin(100) = .45014, .22477, .08225 (computed separately).
  const stripes=image(8,4,x=>x%2?[100,80,60]:[200,150,100])
  close(L.greyEdge(stripes),[.450143,.224767,.082251],1e-5,'stripes')
  close(L.greyEdge(image(4,8,(x,y)=>y%2?[100,80,60]:[200,150,100])),[.450143,.224767,.082251],1e-5,'horizontal stripes: the vertical gradient counts too')
  // A clipped white block on the right adds no edges.
  const clipped=image(12,4,x=>x>=8?[255,255,255]:x%2?[100,80,60]:[200,150,100])
  close(L.greyEdge(clipped),[.450143,.224767,.082251],1e-5,'clipped block ignored')
  assert.equal(L.greyEdge(image(4,4,()=>[90,90,90])),null,'a flat image has no edge to read')
  // Stripes on columns 0-7 of 16, flat after: 21 of the 45 read pixels sit on an edge, so the mean is
  // the step x (21/45)^(1/6) = .88071 (p = 6): .39645, .19796, .07244.
  const half=image(16,4,x=>x>=7||x%2?[100,80,60]:[200,150,100])
  close(L.greyEdge(half),[.396447,.197956,.072440],1e-5,'Minkowski p=6 mean')
})

test('a light\'s cast is the a*, b* of a grey it lights to L* 70, whatever its intensity',()=>{
  close(L.castOf([.2,.2,.2]),[0,0],1e-3,'neutral')
  close(L.castOf(light(0,-20,.3)),[0,-20],1e-3,'blue, dim')
  close(L.castOf(light(6,9,4)),[6,9],1e-3,'warm, bright')
})

test('only the part of a light outside ordinary light is corrected, to the box edge, keeping luminance',()=>{
  const box={a:[-2,7],b:[-5,14]}
  assert.equal(L.castGains(light(3,8,.5),box),null,'inside the box: no correction')
  assert.equal(L.castGains(light(7,-5,.5),box),null,'on the edge: no correction')
  assert.equal(L.castGains(null,box),null)
  // Blue shade b* -20 -> -5 (the edge); a* 0 is inside and kept.
  const e=light(0,-20,.5),g=L.castGains(e,box),lit=e.map((v,k)=>v*g[k])
  close(L.castOf(lit),[0,-5],1e-3,'corrected light')
  const Y=([r,gg,b])=>.2126729*r+.7151522*gg+.0721750*b
  assert.ok(Math.abs(Y(lit)/Y(e)-1)<1e-4,'luminance kept: '+Y(lit)/Y(e))
  // Both axes out: a* 12 -> 7, b* 30 -> 14.
  close(L.castOf(light(12,30,.5).map((v,k)=>v*L.castGains(light(12,30,.5),box)[k])),[7,14],1e-3,'warm cast')
})

test('ordinary light is the derivation photos\' box, and a light inside it is left alone by default',()=>{
  assert.deepEqual(L.ORDINARY_LIGHT,{a:[1.195,12.001],b:[-6.138,24.582]})
  assert.equal(L.castGains(light(1.61,5.46)),null,'bonanni\'s light')
  // A blue shade, b* -20: corrected to the box's b* edge, a* (3) kept.
  const e=light(3,-20)
  close(L.castOf(e.map((v,k)=>v*L.castGains(e)[k])),[3,-6.138],1e-3,'default box')
})

test('balance applies the gains in linear light to an sRGB texel; no gains leave the texel as it is',()=>{
  const t=[120,100,140]
  assert.equal(L.balance(t,null),t,'same object, no copy')
  assert.equal(L.balance(undefined,[1,1,1]),undefined,'an atlas hole stays a hole')
  // A grey lit to L* 70 by the blue light reads b* -20; balanced with that light's gains it reads b* -5.
  const box={a:[-2,7],b:[-5,14]},e=light(0,-20),g=L.castGains(e,box)
  const seen=e.map(v=>255*(v<=.0031308?12.92*v:1.055*v**(1/2.4)-.055))
  const out=toLab(L.balance(seen,g))
  close(out.slice(1),[0,-5],.01,'balanced grey')
})
