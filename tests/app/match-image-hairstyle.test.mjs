import {test} from 'node:test'
import assert from 'node:assert/strict'
import {measureHair,pickHairStyle,epicStyleAttributes,FRINGE,HAIR_MIN_AREA,browCover,BROW_HIDDEN} from '../../src/app/match-image/hair.js'
import {matchImage} from '../../src/app/match-image/index.js'
import {planMatch} from '../../src/app/match-image/plan.js'
import {classify} from '../../src/app/match-image/classify.js'
import {outsidePaths} from '../../src/app/match-image/diff.js'
import {face,scene} from './fixtures/match-image.mjs'

globalThis.window??=new EventTarget()

// Face in detect()'s frame: forehead top (10) y .16, chin (152) y -.16,
// cheeks (234/454) x ±.12, brows at y .06 from x -.09 to .09.
const points=[]
Object.assign(points,{10:{x:0,y:.16},152:{x:0,y:-.16},234:{x:-.12,y:0},454:{x:.12,y:0},70:{x:-.09,y:.06},300:{x:.09,y:.06}})
for(const i of [63,105,66,107,336,296,334,293])points[i]={x:0,y:.06}
const shoulders=[];shoulders[11]={x:.2,y:-.3,confidence:.9};shoulders[12]={x:-.2,y:-.3,confidence:.9}
// A 240x320 mask. Hair fills a cap above the brows outside the oval, down to
// endY at the sides; `fringe` is the fraction of the forehead strip covered
// (from the top), so 1 is full bangs.
function mask({endY=-.45,fringe=0,cap=true}={}){
  const width=240,height=320,ratio=width/height,data=new Uint8Array(width*height)
  for(let v=0;v<height;v++)for(let u=0;u<width;u++){
    const x=((u+.5)/width-.5)*ratio,y=.5-(v+.5)/height
    const inFace=(x/.12)**2+(y/.16)**2<=1
    const forehead=Math.abs(x)<=.09&&y>=.06&&y<=.16
    let hair=cap&&Math.abs(x)<.24&&y<.3&&y>endY&&!inFace
    if(forehead&&y>=.16-fringe*.1)hair=true
    if(inFace&&!forehead)hair=false
    data[v*width+u]=hair?1:0
  }
  return {width,height,data}
}

test('hair measures: long with full bangs, short without, medium, and no hair',()=>{
  const long=measureHair(mask({fringe:1}),points,shoulders)
  assert.deepEqual([long.length,long.confident,long.fringe>.9,long.reachesBottom],['long',true,true,false])
  const short=measureHair(mask({endY:-.1}),points,shoulders)
  assert.equal(short.length,'short')
  assert.ok(short.fringe<FRINGE,String(short.fringe))
  const medium=measureHair(mask({endY:-.25}),points,shoulders)
  assert.equal(medium.length,'medium')
  const bald=measureHair(mask({cap:false}),points,shoulders)
  assert.equal(bald.confident,false)
  assert.ok(bald.coverage<HAIR_MIN_AREA)
})

test('hair measures: boundaries overshoot the constants (fringe 0.45, chin, shoulders)',()=>{
  assert.ok(measureHair(mask({fringe:.55}),points,shoulders).fringe>FRINGE)
  assert.ok(measureHair(mask({fringe:.35}),points,shoulders).fringe<FRINGE)
  // Chin at -.16: ends 0.1 face height (.032) below it is the short/medium line.
  assert.equal(measureHair(mask({endY:-.18}),points,shoulders).length,'short')
  assert.equal(measureHair(mask({endY:-.21}),points,shoulders).length,'medium')
  // Shoulders at -.3.
  assert.equal(measureHair(mask({endY:-.28}),points,shoulders).length,'medium')
  assert.equal(measureHair(mask({endY:-.33}),points,shoulders).length,'long')
  // Without shoulders: a face height (.32) below the chin.
  assert.equal(measureHair(mask({endY:-.45}),points).length,'medium')
  assert.equal(measureHair(mask({endY:-.49}),points).length,'long')
  // Hair cut by the image bottom counts as long.
  assert.equal(measureHair(mask({endY:-.6}),points).reachesBottom,true)
  assert.equal(measureHair(mask({endY:-.6}),points).length,'long')
})

test('style pick: nearest length, then fringe; reports what differs',()=>{
  const styles=['Hair_S_Casual','Hair_M_BobStraight'].map(cut=>({cut,id:'epic:'+cut,name:cut,...epicStyleAttributes(cut)}))
  assert.deepEqual(epicStyleAttributes('Hair_L_Waves'),{length:'long',fringe:null})
  assert.equal(epicStyleAttributes('Fringe'),null)
  const long={confident:true,length:'long',fringe:.7}
  assert.deepEqual(pickHairStyle(long,styles),{...styles[1],exact:false,differs:['length','fringe']})
  assert.equal(pickHairStyle({confident:true,length:'short',fringe:0},styles).cut,'Hair_S_Casual')
  const both=[{id:'a',length:'long',fringe:false},{id:'b',length:'long',fringe:true}]
  assert.deepEqual(pickHairStyle(long,both),{id:'b',length:'long',fringe:true,exact:true,differs:[]})
  assert.equal(pickHairStyle({confident:false,length:'long',fringe:1},styles),null)
  assert.equal(pickHairStyle(long,[]),null)
})

test('hair paths are writable only by the hair step',()=>{
  const p=planMatch(classify({face:face()}))
  assert.deepEqual(p.deniedPaths,[])
  const noFace=planMatch(classify({pose:null,face:null}))
  const before={look:{skin:'#a',groom:null,hair:'none'}},after={look:{skin:'#b',groom:{cut:'x'},hair:'studio'}}
  assert.deepEqual(outsidePaths(before,after,['look'],noFace.deniedPaths).sort(),['look.groom','look.hair'])
})

function editor(s){
  const log={edits:[],toasts:[]}
  const ctx={s,loading:false,pending:null,motion:{active:false},fixed:false,dom:{busy:{textContent:''}},
    snapshot:()=>structuredClone(ctx.s),
    async task(_,fn){ctx.loading=true;try{return await fn()}finally{ctx.loading=false}},
    edit(write,phase,options){log.edits.push(options);write(ctx.s)},notify:(...a)=>log.toasts.push(a)}
  return {ctx,log}
}
function run(hair,{styles}={}){
  const hairScene=scene(),base=face({height:.32})
  const pts=base.points.map((p,i)=>hairScene.points[i]??p)
  const found={pose:null,face:{...base,points:pts},hair}
  const {ctx,log}=editor({engine:'epic',attachments:{},head:{jaw:1},look:{skin:'#c',hairColor:'#4f392c',hair:'none',showHair:false,head:'scalp',shade:'clay'},angles:{}})
  const calls=[]
  const deps={decode:async()=>({image:{src:'b'},release(){}}),detect:async()=>found,locked:async()=>false,bodyHeight:()=>1.7,
    pixels:()=>hairScene.pixels,
    compute:async(_,[pair],isFace,scope,{base})=>({results:[],outcome:{state:base,placements:[[pair.key,{x:0,height:.3}]],changed:[]}}),
    appearance:async(_,state)=>({state,info:{skin:{changed:0}}}),
    hairStyles:async()=>styles??['Hair_S_Casual','Hair_M_BobStraight'].map(cut=>({cut,id:'epic:'+cut,name:cut==='Hair_S_Casual'?'Short Casual':'Bob Straight',...epicStyleAttributes(cut)})),
    groomFor:async cut=>{calls.push(cut);return {cut,density:20000}}}
  return {ctx,log,calls,deps}
}

test('a long fringed photo applies the closest installed cut with the sampled colour in ONE edit',async()=>{
  const t=run(null)
  const found=await t.deps.detect()
  t.deps.detect=async()=>({...found,hair:maskFor(found.face.points)})
  await matchImage(t.ctx,{name:'p.jpg',type:'image/jpeg'},t.deps)
  assert.equal(t.log.edits.length,1)
  assert.deepEqual(t.calls,['Hair_M_BobStraight'])
  const {look}=t.ctx.s
  assert.deepEqual({hair:look.hair,showHair:look.showHair,head:look.head,shade:look.shade,hairColor:look.hairColor},
    {hair:'studio',showHair:true,head:'none',shade:'studio',hairColor:'#34221a'})
  assert.deepEqual(look.groom,{cut:'Hair_M_BobStraight',density:20000,title:'Bob Straight',libraryId:'epic:Hair_M_BobStraight',recentId:''})
  assert.deepEqual(t.ctx.s.attachments,{})
  assert.match(t.log.toasts[0][0],/ · Hairstyle · Bob Straight \(closest available; photo: long\) · Hair colour #34221a · /)
})

test('no hair package: the cut is skipped with a reason and the colour still applies',async()=>{
  const t=run({error:'Package unavailable. Check Settings → Packages.'})
  await matchImage(t.ctx,{name:'p.jpg',type:'image/jpeg'},t.deps)
  assert.deepEqual(t.calls,[])
  assert.equal(t.ctx.s.look.hair,'none')
  assert.equal(t.ctx.s.look.hairColor,'#34221a')
  assert.match(t.log.toasts[0][0],/ · Hairstyle skipped · hair model unavailable · Hair colour #34221a · /)
})

test('no hair in the mask (bald or a hat): no cut',async()=>{
  const t=run({width:4,height:4,data:new Uint8Array(16)})
  await matchImage(t.ctx,{name:'p.jpg',type:'image/jpeg'},t.deps)
  assert.deepEqual(t.calls,[])
  assert.match(t.log.toasts[0][0],/ · Hairstyle skipped · too little hair in view · /)
})

// Hair everywhere outside the face oval down to the image bottom.
function maskFor(pts){
  const width=200,height=200,ratio=1,data=new Uint8Array(width*height)
  const cx=(pts[234].x+pts[454].x)/2,rx=Math.abs(pts[454].x-pts[234].x)/2,top=pts[10].y,chin=pts[152].y,cy=(top+chin)/2,ry=(top-chin)/2
  for(let v=0;v<height;v++)for(let u=0;u<width;u++){
    const x=((u+.5)/width-.5)*ratio,y=.5-(v+.5)/height
    data[v*width+u]=((x-cx)/rx)**2+((y-cy)/ry)**2>1&&Math.abs(x-cx)<rx*2.2?1:0
  }
  return {width,height,data}
}

test('brow cover: fraction of each padded brow band under hair',()=>{
  const pts=[];pts[33]={x:-.1,y:.1};pts[263]={x:.1,y:.1}
  ;[70,63,105,66,107].forEach((i,k)=>pts[i]={x:-.12+k*.02,y:.15});[336,296,334,293,300].forEach((i,k)=>pts[i]={x:.04+k*.02,y:.15})
  // Hair down to y .15 (the brow line) on the subject's right only.
  const width=200,height=200,data=new Uint8Array(width*height)
  for(let v=0;v<height;v++)for(let u=0;u<width;u++){const x=(u+.5)/width-.5,y=.5-(v+.5)/height;data[v*width+u]=x<0&&y>.15?1:0}
  const [right,left]=browCover({width,height,data},pts)
  assert.ok(right>BROW_HIDDEN&&right<.7,String(right))
  assert.equal(left,0)
  assert.equal(browCover({width,height,data},[]),null)
})

test('brows covered by bangs are skipped (flag to the appearance fit), with a reason in the toast',async()=>{
  const t=run(null)
  const found=await t.deps.detect()
  const pts=found.face.points
  // Hair everywhere above the lower edge of the brows: full bangs.
  const browBottom=Math.min(...[70,63,105,66,107,336,296,334,293,300].map(i=>pts[i].y))
  const width=200,height=200,data=new Uint8Array(width*height)
  for(let v=0;v<height;v++)for(let u=0;u<width;u++)data[v*width+u]=.5-(v+.5)/height>browBottom-.02?1:0
  t.deps.detect=async()=>({...found,hair:{width,height,data}})
  let flag
  t.deps.appearance=async(_,state,pair,data)=>{flag=data.browsHidden;return {state,info:{skin:{changed:0}}}}
  await matchImage(t.ctx,{name:'p.jpg',type:'image/jpeg'},t.deps)
  assert.equal(flag,true)
  assert.match(t.log.toasts[0][0],/ · Appearance unchanged · Brows skipped · \d+% hidden by hair · /)
  // One brow covered is enough: the fit reads both together.
  const o=run(null),cx=(pts[234].x+pts[454].x)/2
  const split=pts.slice()
  ;[70,63,105,66,107].forEach((i,k)=>split[i]={...pts[i],x:cx-.1+k*.015});[336,296,334,293,300].forEach((i,k)=>split[i]={...pts[i],x:cx+.04+k*.015})
  const half=new Uint8Array(width*height)
  for(let v=0;v<height;v++)for(let u=0;u<width;u++)half[v*width+u]=(u+.5)/width-.5<cx&&.5-(v+.5)/height>browBottom-.02?1:0
  o.deps.detect=async()=>({...found,face:{...found.face,points:split},hair:{width,height,data:half}})
  let one
  o.deps.appearance=async(_,state,pair,data)=>{one=data.browsHidden;return {state,info:{skin:{changed:0}}}}
  await matchImage(o.ctx,{name:'p.jpg',type:'image/jpeg'},o.deps)
  assert.equal(one,true)
  // Without hair over the brows the flag is not set.
  const u=run(null)
  let none='unset'
  u.deps.appearance=async(_,state,pair,data)=>{none=data.browsHidden;return {state,info:{skin:{changed:0}}}}
  await matchImage(u.ctx,{name:'p.jpg',type:'image/jpeg'},u.deps)
  assert.equal(none,undefined)
})
