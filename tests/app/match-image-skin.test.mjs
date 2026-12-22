import {test} from 'node:test'
import assert from 'node:assert/strict'
import {matchImage} from '../../src/app/match-image/index.js'
import {face} from './fixtures/match-image.mjs'

globalThis.window??=new EventTarget()

// Two almond eyes (contour landmarks on ellipses) with an iris disc, on a
// 200x200 photo (ratio 1). The sclera has a strong colour cast: the kind the
// removed sclera white balance used to "correct", which a pale-blue iris or a
// yellowed sclera also produces.
const contours=[[33,7,163,144,145,153,154,155,133,173,157,158,159,160,161,246],[263,249,390,373,374,380,381,382,362,398,384,385,386,387,388,466]]
function eyesScene(cast){
  const points=[],centres=[[-.15,.1],[.2,.13]]
  contours.forEach((ids,e)=>{
    const [cx,cy]=centres[e]
    ids.forEach((id,k)=>{const t=k/ids.length*2*Math.PI;points[id]={x:cx+.08*Math.cos(t),y:cy+.035*Math.sin(t),confidence:1}})
  })
  points[468]={x:-.15,y:.1};points[469]={x:-.135,y:.1};points[473]={x:.2,y:.13};points[474]={x:.215,y:.13}
  const width=200,height=200,data=new Uint8ClampedArray(width*height*4)
  for(let v=0;v<height;v++)for(let u=0;u<width;u++){
    const x=(u+.5)/width-.5,y=.5-(v+.5)/height
    let c=[200,150,120,255]
    for(const [cx,cy] of centres)
      if(((x-cx)/.08)**2+((y-cy)/.035)**2<=1)c=Math.hypot(x-cx,y-cy)<.017?[205,215,250,255]:y>cy+.02?[90,80,70,255]:[...cast,255]
    data.set(c,4*(v*width+u))
  }
  return {pixels:{width,height,data},points}
}

test('the skin fit receives the face photo as taken, even with a strongly cast sclera; the toast reports no white balance',async()=>{
  for(const cast of [[170,175,185],[106,63,50]]){   // bluish (pale-blue irises), yellow (warm light, yellowed sclera)
    const {pixels,points}=eyesScene(cast),base=face({height:.32})
    const pts=base.points.map((p,i)=>points[i]??p),photo={...pixels,ratio:1}
    const before=[...photo.data]
    let seen
    const s={engine:'epic',attachments:{},head:{},look:{skin:'#c'},angles:{}},toasts=[]
    const ctx={s,loading:false,pending:null,motion:{active:false},fixed:false,dom:{busy:{textContent:''}},snapshot:()=>structuredClone(ctx.s),
      async task(_,fn){ctx.loading=true;try{return await fn()}finally{ctx.loading=false}},edit(w){w(ctx.s)},notify:(...a)=>toasts.push(a)}
    await matchImage(ctx,{name:'p.jpg',type:'image/jpeg'},{decode:async()=>({image:{},release(){}}),detect:async()=>({pose:null,face:{...base,points:pts,photo}}),
      locked:async()=>false,bodyHeight:()=>1.7,pixels:()=>({data:new Uint8ClampedArray(4),width:1,height:1}),
      compute:async(_,[pair],f,scope,{base})=>({results:[],outcome:{state:base,placements:[[pair.key,{x:0,height:.3}]],changed:[]}}),
      appearance:async(_,state,pair,data)=>{seen=data;return {state,info:{skin:{changed:0}}}},hairStyles:async()=>[],groomFor:async()=>null})
    // assert.ok, not equal/deepEqual: a failing diff of two 160 000-value pixel
    // buffers takes gigabytes (an uncapped run of it once filled the host).
    assert.ok(seen.photo===photo,'the very same photo object')
    assert.ok(seen.photo.data.every((v,i)=>v===before[i]),'its pixels unchanged')
    assert.match(toasts[0][0],/Appearance/)
    assert.doesNotMatch(toasts[0][0],/White balance/)
  }
})

test('detected hands reach the skin fit with the face, so they can be left out of the skin',async()=>{
  // (The head-crop exclusion in index.js is not reachable here: a crop face
  // never gets this far with these stubs.)
  const hands=[{side:'r',score:.9,points:Array.from({length:21},(_,i)=>({x:.1+i/200,y:-.2,z:0}))}]
  {
    const {pixels,points}=eyesScene([200,170,150]),base=face({height:.32})
    const pts=base.points.map((p,i)=>points[i]??p),photo={...pixels,ratio:1}
    let seen
    const s={engine:'epic',attachments:{},head:{},look:{skin:'#c'},angles:{}}
    const ctx={s,loading:false,pending:null,motion:{active:false},fixed:false,dom:{busy:{textContent:''}},snapshot:()=>structuredClone(ctx.s),
      async task(_,fn){ctx.loading=true;try{return await fn()}finally{ctx.loading=false}},edit(w){w(ctx.s)},notify:()=>{}}
    await matchImage(ctx,{name:'p.jpg',type:'image/jpeg'},{decode:async()=>({image:{},release(){}}),
      detect:async()=>({pose:null,hands,face:{...base,points:pts,photo}}),
      locked:async()=>false,bodyHeight:()=>1.7,pixels:()=>({data:new Uint8ClampedArray(4),width:1,height:1}),
      compute:async(_,[pair],f,scope,{base})=>({results:[],outcome:{state:base,placements:[[pair.key,{x:0,height:.3}]],changed:[]}}),
      appearance:async(_,state,pair,data)=>{seen=data;return {state,info:{skin:{changed:0}}}},hairStyles:async()=>[],groomFor:async()=>null})
    assert.ok(seen,'the appearance fit ran')
    assert.ok(seen.hands===hands,'the detected hands are passed')
  }
})
