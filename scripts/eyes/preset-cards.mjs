// Original miniature eye studies. Run from the project root with
// node scripts/eyes/preset-cards.mjs. No editor, model, or texture inputs.
import {chromium} from 'playwright-core'
import {mkdir,writeFile} from 'node:fs/promises'

// Outer stroma, inner collarette, width of the inner color, fiber contrast.
const studies=[
  ['442713','321906',.22,.8], // espresso
  ['754c20','48230e',.41,.72],
  ['875011','69330a',.42,.74],
  ['545865','272d37',.32,.85], // slate
  ['747d82','5c6261',.39,.87],
  ['666f7c','39404c',.25,.66],
  ['464d3a','373d28',.45,.55], // olive
  ['77735b','514e2e',.52,.83],
  ['7f827a','666345',.34,1.03],
  ['62737b','754e28',.48,.79], // central heterochromia
  ['767347','7b4620',.52,.83],
  ['7e8382','60554a',.31,.86]
]

function paint([outer,inner,band,contrast,index]){
  const canvas=document.createElement('canvas')
  canvas.width=204;canvas.height=140
  const ctx=canvas.getContext('2d')
  const pixels=ctx.createImageData(canvas.width,canvas.height)
  const color=hex=>hex.match(/../g).map(x=>parseInt(x,16))
  const rim=color(outer),heart=color(inner)
  const {sin,cos,exp,hypot,atan2,floor,PI}=Math
  const mix=(a,b,w)=>a+(b-a)*w
  const step=(a,b,x)=>{
    const t=Math.max(0,Math.min(1,(x-a)/(b-a)))
    return t*t*(3-2*t)
  }
  const soft=x=>exp(-x*x)
  const rand=()=>{
    index=(Math.imul(index,1664525)+1013904223)>>>0
    return index/4294967296
  }
  const grain=Float32Array.from({length:4096},()=>rand()*2-1)
  function noise(angle,n){
    const f=angle*n,i=floor(f)
    const a=(i%n+n)%n
    return mix(grain[a+n],grain[(a+1)%n+n],step(0,1,f-i))
  }
  const top=x=>-48+10*x*x+5*x**3
  const bottom=x=>62-7*x*x-2*x**3
  for(let y=0,k=0;y<canvas.height;y++)for(let x=0;x<canvas.width;x++,k+=4){
    const u=(x-103)/52,v=(y-63)/61,r=hypot(u,v),turn=atan2(v,u)/(2*PI)
    const upper=y-63-top(u),lower=bottom(u)-(y-63)
    const edge=Math.min(upper,lower)
    const lid=194-117*soft((edge+1)/9)+22*soft((edge+15)/8)-19*soft((edge+23)/5)
    const white=222-20*u*u-27*v*v-17*soft((r-1)/.21)
    const shadow=1-.74*soft(upper/30)-.21*soft(lower/9)
    const clear=step(-2,6,edge)
    // Fork long radial bundles around the irregular inner ridge. Keep the
    // short filaments and outer contraction rings at independent scales.
    const a=turn+.002*sin(18*r+noise(turn,14))+.006*r*noise(turn,31)+.004*sin(9*r+5*noise(turn,46))
    const ridge=.4+.6*band+.07*noise(a,22)+.043*noise(a,84)
    const strand=noise(a,243)*.29+noise(a,109)*.2+noise(turn,41)*.09
    const pits=step(.36,.8,noise(a,65))*soft((r-ridge)/.16)
    const grooves=cos(77*r+4*noise(turn,12))*step(.78,.94,r)
    const flecks=noise(turn+.08*r,198)*noise(turn-.15*r,112)
    const pigment=1+contrast*(.81*strand+.32*soft((r-ridge)/.023)-.66*pits+.08*grooves+.45*flecks+.22*(rand()-.5))
    const dark=1-.71*step(.79,1,r)
    const light=.86+.03*v-.04*u
    const pupil=step(.385,.417,r+.004*noise(a,53))
    const haze=.07*soft((u+.15)/.8)*soft((v+.48)/.34)
    const gloss=1.21*soft(hypot((u-.32)/.046,(v-.016)/.05))+.23*soft(hypot((u-.32)/.105,(v-.016)/.11))
    const box=.47*soft(((u+1.02)/.46)**4)*soft(((v+.36-.024*u*u)/.157)**2)
      *(1-.57*step(-.29,-.52,v)*cos(u*67+v*21+6*sin(7*u))**6)
    const wet=.72*soft((lower-3)/1.55)*soft((u-.18)/.32)
    const specular=(gloss+box+haze+wet)*clear
    const scatter=(rand()-.5)*5
    const veins=step(1.05,1.45,r)*step(.55,.99,noise(v*.31+.017*sin(u*11+v*6)+u*v*.056+.005*sin(53*u),199))*11
    for(let c=0;c<3;c++){
      const base=mix(heart[c],rim[c],step(ridge-.08,ridge+.12,r))
      const iris=mix([9,10,15][c],8+base*pigment*dark*light,pupil)
      const globe=mix(iris,white+[9,-2-veins,-6-.67*veins][c],step(.92,1.095,r))
      const value=mix(lid,globe*shadow,clear)
      pixels.data[k+c]=mix(value,[250,252,255][c],specular)+scatter
    }
    pixels.data[k+3]=255
  }
  ctx.putImageData(pixels,0,0)
  for(const upper of [true,false]){
    for(let i=0;i<150;i++){
      const u=rand()*4-2,x=103+52*u
      const y=63+(upper?top:bottom)(u)+(upper?-1:1)*(6+rand()*8)
      const span=(upper?-1:1)*(7+rand()*24)
      const curl=(rand()-.3)*19+12*u
      ctx.beginPath()
      ctx.moveTo(x,y)
      ctx.quadraticCurveTo(x+curl*.5,y-span*.21,x+curl,y+span)
      ctx.strokeStyle=rand()<.6?'#26243136':'#fff6'
      ctx.lineWidth=.38+rand()*.68
      ctx.stroke()
    }
  }
  return canvas.toDataURL('image/webp',.88).split(',')[1]
}

const target='public/thumbs/features'
await mkdir(target,{recursive:true})
const browser=await chromium.launch({channel:'chrome',headless:true})
try{
  const page=await browser.newPage()
  for(const [i,study] of studies.entries()){
    const data=await page.evaluate(paint,[...study,i+1])
    await writeFile(target+'/eye-'+String(i+1).padStart(2,'0')+'.webp',Buffer.from(data,'base64'))
  }
}finally{await browser.close()}
