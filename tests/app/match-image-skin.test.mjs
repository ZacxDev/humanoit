import {test} from 'node:test'
import assert from 'node:assert/strict'
import {scleraWhite,balance,SCLERA,GAIN_LIMIT,MIN_SCLERA} from '../../src/app/match-image/skin.js'
import {matchImage} from '../../src/app/match-image/index.js'
import {face} from './fixtures/match-image.mjs'

globalThis.window??=new EventTarget()
const lum=(r,g,b)=>.2126*r+.7152*g+.0722*b

// Two almond eyes (contour landmarks on ellipses) with an iris disc, on a
// 200x200 photo (ratio 1). The sclera has a colour cast; part of the eye is
// lid shadow, which must not count as white, and the iris is a light blue
// as bright as the sclera, which must be excluded by position.
const contours=[[33,7,163,144,145,153,154,155,133,173,157,158,159,160,161,246],[263,249,390,373,374,380,381,382,362,398,384,385,386,387,388,466]]
function eyesScene({cast=[170,190,230],reverse=false}={}){
  const points=[],centres=[[-.15,.1],[.2,.13]]
  contours.forEach((ids,e)=>{
    const [cx,cy]=centres[e]
    ids.forEach((id,k)=>{const t=k/ids.length*2*Math.PI;points[id]={x:cx+.08*Math.cos(t),y:cy+.035*Math.sin(t),confidence:1}})
  })
  points[468]={x:-.15,y:.1};points[469]={x:-.135,y:.1};points[473]={x:.2,y:.13};points[474]={x:.215,y:.13}
  const width=200,height=200,data=new Uint8ClampedArray(width*height*4)
  for(let v=0;v<height;v++)for(let u=0;u<width;u++){
    const x=((u+.5)/width-.5)*(reverse?-1:1),y=.5-(v+.5)/height
    let c=[200,150,120,255]
    for(const [cx,cy] of centres){
      if(((x-cx)/.08)**2+((y-cy)/.035)**2<=1){
        c=Math.hypot(x-cx,y-cy)<.017?[205,215,250,255]:y>cy+.02?[90,80,70,255]:[...cast,255]
      }
    }
    data.set(c,4*(v*width+u))
  }
  return {pixels:{width,height,data,reverse},points}
}

test('sclera white patch: gains bring the sclera to a slightly warm white at the same luminance',()=>{
  const {pixels,points}=eyesScene()
  const w=scleraWhite(pixels,points)
  assert.deepEqual(w.rgb,[170,190,230])
  assert.ok(w.samples>=MIN_SCLERA)
  const out=w.rgb.map((v,i)=>v*w.gains[i])
  // A slightly warm white: G/R 0.97, B/R 0.94.
  assert.ok(Math.abs(out[1]/out[0]-.97)<.01&&Math.abs(out[2]/out[0]-.94)<.01,out.join(','))
  assert.ok(Math.abs(lum(...out)/lum(...w.rgb)-1)<.01)
  // Mirrored retry photo: same gains.
  assert.deepEqual(scleraWhite(eyesScene({reverse:true}).pixels,points).gains,w.gains)
})

test('gains are limited, and no eyes means no white balance',()=>{
  const w=scleraWhite(eyesScene({cast:[255,40,40]}).pixels,eyesScene().points)
  assert.ok(w.gains.every(g=>g>=GAIN_LIMIT[0]&&g<=GAIN_LIMIT[1]))
  assert.ok(w.gains.includes(GAIN_LIMIT[0])||w.gains.includes(GAIN_LIMIT[1]))
  assert.equal(scleraWhite(eyesScene().pixels,[]),null)
})

test('balance scales channels and leaves the input untouched',()=>{
  const px={width:1,height:1,data:new Uint8ClampedArray([100,100,100,255])}
  const out=balance(px,[1.2,1,.5])
  assert.deepEqual([...out.data],[120,100,50,255])
  assert.deepEqual([...px.data],[100,100,100,255])
})

test('the appearance fit receives the white-balanced face photo; the toast reports the gains',async()=>{
  const {pixels,points}=eyesScene(),base=face({height:.32})
  const pts=base.points.map((p,i)=>points[i]??p)
  const photo={...pixels,ratio:1}
  const found={pose:null,face:{...base,points:pts,photo}}
  let seen
  const s={engine:'epic',attachments:{},head:{},look:{skin:'#c'},angles:{}},toasts=[]
  const ctx={s,loading:false,pending:null,motion:{active:false},fixed:false,dom:{busy:{textContent:''}},snapshot:()=>structuredClone(ctx.s),
    async task(_,fn){ctx.loading=true;try{return await fn()}finally{ctx.loading=false}},edit(w){w(ctx.s)},notify:(...a)=>toasts.push(a)}
  await matchImage(ctx,{name:'p.jpg',type:'image/jpeg'},{decode:async()=>({image:{},release(){}}),detect:async()=>found,
    locked:async()=>false,bodyHeight:()=>1.7,pixels:()=>({data:new Uint8ClampedArray(4),width:1,height:1}),
    compute:async(_,[pair],f,scope,{base})=>({results:[],outcome:{state:base,placements:[[pair.key,{x:0,height:.3}]],changed:[]}}),
    appearance:async(_,state,pair,data)=>{seen=data;return {state,info:{skin:{changed:0}}}},hairStyles:async()=>[],groomFor:async()=>null})
  const k=4*(80*200+60)   // x -0.1975, y 0.0975: sclera beside the right iris
  assert.deepEqual([...photo.data.slice(k,k+3)],[170,190,230],'the detection photo is not modified')
  const r=seen.photo.data
  assert.ok(Math.abs(r[k+1]/r[k]-.97)<.02&&Math.abs(r[k+2]/r[k]-.94)<.02,[r[k],r[k+1],r[k+2]].join(','))
  assert.match(toasts[0][0],/ · White balance ×\d\.\d\d\/\d\.\d\d\/\d\.\d\d · /)
})
