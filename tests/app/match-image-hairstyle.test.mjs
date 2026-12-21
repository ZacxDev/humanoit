import {test} from 'node:test'
import assert from 'node:assert/strict'
import {measureHair,pickHairStyle,groomAttributes,FRINGE,HAIR_MIN_AREA,browCover,BROW_HIDDEN} from '../../src/app/match-image/hair.js'
import {matchImage,hairStyles} from '../../src/app/match-image/index.js'
import {planMatch} from '../../src/app/match-image/plan.js'
import {classify} from '../../src/app/match-image/classify.js'
import {outsidePaths} from '../../src/app/match-image/diff.js'
import {face,scene,paintHair} from './fixtures/match-image.mjs'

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
  // Attributes as measured from the installed cuts' strands.
  const styles=[{source:'library',id:'library:crop',length:'short',fringe:false},
    {source:'library',id:'library:bob',length:'medium',fringe:false}]
  const long={confident:true,length:'long',fringe:.7}
  assert.deepEqual(pickHairStyle(long,styles),{...styles[1],exact:false,download:null,noBangs:true,differs:['length','fringe']})
  assert.equal(pickHairStyle({confident:true,length:'short',fringe:0},styles).id,'library:crop')
  const both=[{id:'a',length:'long',fringe:false},{id:'b',length:'long',fringe:true}]
  assert.deepEqual(pickHairStyle(long,both),{id:'b',length:'long',fringe:true,exact:true,download:null,noBangs:false,differs:[]})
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
  let seen=found
  const deps={decode:async()=>({image:{src:'b'},release(){}}),detect:async()=>found,locked:async()=>false,bodyHeight:()=>1.7,
    // The photo's hair is where the segmenter mask says it is.
    pixels:()=>seen.hair?.data?paintHair(hairScene.pixels,seen.hair):hairScene.pixels,
    compute:async(_,[pair],isFace,scope,{base})=>({results:[],outcome:{state:base,placements:[[pair.key,{x:0,height:.3}]],changed:[]}}),
    appearance:async(_,state)=>({state,info:{skin:{changed:0}}}),
    hairStyles:async()=>styles??[['crop','Crop','short'],['bob','Bob','medium']]
      .map(([key,name,length])=>({source:'library',id:'library:'+key,name,length,fringe:false})),
    groomFor:async style=>{calls.push(style.id);return {groom:{cut:'custom',density:20000,strandOnly:true,pending:false},item:{id:'wig-'+style.id.slice(8),name:style.name+'.hair'}}},
    attachGroom:async()=>{}}
  return {ctx,log,calls,deps,seen:f=>(seen=f)}
}

test('a long fringed photo applies the closest installed cut with the sampled colour in ONE edit',async()=>{
  const t=run(null)
  const found=await t.deps.detect()
  t.deps.detect=async()=>(t.seen({...found,hair:maskFor(found.face.points)}))
  await matchImage(t.ctx,{name:'p.jpg',type:'image/jpeg'},t.deps)
  assert.equal(t.log.edits.length,1)
  assert.deepEqual(t.calls,['library:bob'])
  const {look}=t.ctx.s
  assert.deepEqual({hair:look.hair,showHair:look.showHair,head:look.head,shade:look.shade,hairColor:look.hairColor},
    {hair:'studio',showHair:true,head:'none',shade:'studio',hairColor:'#34221a'})
  // The sampled colour also drives the cut's accent and roots (hair-pigment.js).
  assert.deepEqual(look.groom,{cut:'custom',density:20000,strandOnly:true,pending:false,title:'Bob',libraryId:'library:bob',recentId:'',accent:'#34221a',rootColor:'#34221a'})
  assert.deepEqual(t.ctx.s.attachments,{groom:{id:'wig-bob',name:'Bob.hair'}})
  assert.match(t.log.toasts[0][0],/ · Hairstyle · Bob \(closest available; photo: long\) · Hair colour #34221a · /)
})

test('no hair package: the cut and the colour are skipped with one reason (no mask, no hair pixels to read)',async()=>{
  const t=run({error:'Package unavailable. Check Settings → Packages.'})
  await matchImage(t.ctx,{name:'p.jpg',type:'image/jpeg'},t.deps)
  assert.deepEqual(t.calls,[])
  assert.equal(t.ctx.s.look.hair,'none')
  assert.equal(t.ctx.s.look.hairColor,'#4f392c')
  assert.match(t.log.toasts[0][0],/ · Hair colour skipped · hair model unavailable · Nothing changed$/)
})

test('no hair in the mask (bald or a hat): no cut',async()=>{
  const t=run({width:4,height:4,data:new Uint8Array(16)})
  await matchImage(t.ctx,{name:'p.jpg',type:'image/jpeg'},t.deps)
  assert.deepEqual(t.calls,[])
  assert.match(t.log.toasts[0][0],/ · Hair colour skipped · too little hair in view · hairstyle: too little hair in view · /)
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

// ---- Groom attributes from strands (portrait-local metres) ----
// The measuring box on the model: chin 1.49, brow top 1.6401, landmark 10
// at 1.6670, central half of the brows |x| < 0.0308 (see hair.js).
// Curves are straight lines, 24 stations each.
function strands(lines){
  const out=new Float32Array(lines.length*72)
  lines.forEach(([a,b],i)=>{for(let j=0;j<24;j++)for(let d=0;d<3;d++)out[i*72+3*j+d]=a[d]+(b[d]-a[d])*j/23})
  return out
}
const span=(from,to,step=.0005)=>Array.from({length:Math.floor((to-from)/step)+1},(_,i)=>from+i*step)
// Down the back of the head to tip height y: never in front of the face.
const back=y=>span(-.05,.05,.0005).map(x=>[[x,1.72,-.02],[x,y,-.1]])
// Hanging in front of the forehead centre, from its left edge across `frac`.
const bangs=frac=>span(-.0308,-.0308+.0616*frac).map(x=>[[x,1.70,.125],[x,1.62,.125]])
// In front of the skin at the temples only, outside the central half.
const temples=()=>[.031,-.0616].flatMap(x0=>span(x0,x0+.0306)).map(x=>[[x,1.70,.1],[x,1.62,.1]])
// Through the forehead box but inside the skin (z 0.05): not hair over it.
const inside=()=>span(-.0308,.0308).map(x=>[[x,1.70,.05],[x,1.62,.05]])

test('groom attributes: length from the lowest strands below the chin, boundaries overshoot',()=>{
  const at=y=>groomAttributes(strands(back(y)))
  assert.deepEqual(at(1.55),{length:'short',belowChin:-.339,fringe:false,fringeCover:0})
  // Short/medium at 0.1 face heights below the chin; medium/long at the
  // shoulder line, 0.35 below.
  assert.equal(at(1.4812).length,'short')   // 0.05
  assert.equal(at(1.4635).length,'medium')  // 0.15
  assert.deepEqual([at(1.4369).length,at(1.4369).belowChin],['medium',.3])
  assert.equal(at(1.4192).length,'long')    // 0.40
  // A few stray long strands (1% of them) do not make a cut long.
  const stray=back(1.55).slice(0,2).map(([a])=>[a,[a[0],1.0,-.1]])
  assert.equal(groomAttributes(strands([...back(1.55),...stray])).length,'short')
  assert.equal(groomAttributes(new Float32Array(0)),null)
})

test('groom attributes: fringe is hair in front of the forehead centre, not temples or skin',()=>{
  const fringe=lines=>groomAttributes(strands([...back(1.55),...lines]))
  const full=fringe(bangs(1))
  assert.deepEqual([full.fringe,full.fringeCover],[true,1])
  // Threshold 0.45, overshot on both sides.
  assert.deepEqual([fringe(bangs(.55)).fringe,fringe(bangs(.55)).fringeCover],[true,.548])
  assert.deepEqual([fringe(bangs(.35)).fringe,fringe(bangs(.35)).fringeCover],[false,.355])
  // Hair over the outer brow ends (a bob's sides) is not bangs.
  assert.deepEqual([fringe(temples()).fringe,fringe(temples()).fringeCover],[false,0])
  // Strands that pass the box inside the head are not over the skin.
  assert.deepEqual([fringe(inside()).fringe,fringe(inside()).fringeCover],[false,0])
})

// Two short library cuts (traits as the retired MetaHuman cuts measured from their strands: the pick sees only these fields).
const casual={source:'library',id:'library:crop',name:'Crop',length:'short',belowChin:-.249,fringe:false}
const bob={source:'library',id:'library:bob',name:'Bob',length:'short',belowChin:.065,fringe:false}
const shadow={source:'library',id:'library:shadow-blonde',name:'Shadow Blonde · Layered Waves',length:'long',belowChin:1.694,fringe:true}
// The operator's photo, as measured: long, heavy fringe, 1.12 below the chin.
const photo={confident:true,length:'long',fringe:.695,belowChin:1.12,reachesBottom:false}

test('style pick: an installed long fringed pack beats short unfringed cuts for a long fringed photo',()=>{
  const pick=pickHairStyle(photo,[casual,bob,shadow])
  assert.deepEqual(pick,{...shadow,exact:true,download:null,noBangs:false,differs:[]})
})

test('style pick: a downloadable pack is suggested, never picked; missing bangs are reported',()=>{
  const pick=pickHairStyle(photo,[casual,bob,{...shadow,installed:false}])
  // Bob ends nearer the photo's reach than Crop (0.065 vs -0.249).
  assert.equal(pick.id,'library:bob')
  assert.deepEqual([pick.exact,pick.noBangs,pick.differs],[false,true,['length','fringe']])
  assert.deepEqual(pick.download,{id:'library:shadow-blonde',name:'Shadow Blonde · Layered Waves',exact:true})
  // Not suggested when it is no better than what is installed.
  assert.equal(pickHairStyle({...photo,fringe:0},[{...shadow,id:'x',fringe:false},{...shadow,installed:false}]).download,null)
  // Nothing installed: the suggestion alone.
  assert.deepEqual(pickHairStyle(photo,[{...shadow,installed:false}]),
    {download:{id:'library:shadow-blonde',name:'Shadow Blonde · Layered Waves',exact:true},noBangs:true})
  // No fringe in the photo: no bangs note.
  assert.equal(pickHairStyle({...photo,fringe:.2},[casual,bob]).noBangs,false)
})

test('style pick: within a length class the nearest reach below the chin wins',()=>{
  const short=b=>({confident:true,length:'short',fringe:0,belowChin:b,reachesBottom:false})
  assert.equal(pickHairStyle(short(-.3),[bob,casual]).id,'library:crop')
  assert.equal(pickHairStyle(short(.05),[casual,bob]).id,'library:bob')
  // Hair cut off by the image bottom is at least that long: the longer style.
  const a={id:'a',length:'long',fringe:false,belowChin:.45},b={id:'b',length:'long',fringe:false,belowChin:.8}
  assert.equal(pickHairStyle({confident:true,length:'long',fringe:0,belowChin:.5,reachesBottom:true},[a,b]).id,'b')
  assert.equal(pickHairStyle({confident:true,length:'long',fringe:0,belowChin:.5,reachesBottom:false},[b,a]).id,'a')
  // Reach never outweighs fringe: a far-off fringed style beats a near plain one.
  const near={id:'near',length:'long',fringe:false,belowChin:1.1},far={id:'far',length:'long',fringe:true,belowChin:9}
  assert.equal(pickHairStyle(photo,[near,far]).id,'far')
})

test('candidates: library packs, measured from strands; downloadable packs carry catalog traits',async()=>{
  const pack=(id,traits)=>({id,title:'Pack '+id,revision:'1-'+id,keys:[id+'.jpg',id+'.hair'],traits})
  const fibers={p1:strands([...back(1.2),...bangs(1)])}
  const rows=await hairStyles({
    // The retired MetaHuman source is gone: a caller that still passes it gets no such rows.
    installedGrooms:async()=>[{cut:'Hair_S_Casual',name:'Short Casual',id:'epic:Hair_S_Casual'}],
    epicFibers:async()=>strands(back(1.55)),
    // p1's catalog traits are wrong on purpose: the strands decide.
    hairPackages:[pack('p1',{length:'short',fringe:false}),pack('p2',{length:'long',fringe:true}),pack('p3',{length:'long',fringe:true})],
    installed:async item=>item.id!=='p2',
    libraryFibers:async item=>{if(item.id==='p3')throw Error('Library file unavailable.');return fibers[item.id]}
  })
  assert.deepEqual(rows.map(({source,id,length,fringe,installed})=>({source,id,length,fringe,installed})),[
    {source:'library',id:'library:p1',length:'long',fringe:true,installed:undefined},
    {source:'library',id:'library:p2',length:'long',fringe:true,installed:false}])
  assert.equal(rows[0].name,'Pack p1')
})

// ---- Library hair packs through the orchestrator ----
// A pack is applied the way the Hair panel's Library card applies it (groom
// + wig attachment) inside the one match edit; the user's other attachments
// are left exactly as they were.
const wig={id:'wig-sha256',name:'Shadow Blonde · Layered Waves.hair'}
const references=()=>({faceReferenceFront:{id:'ref-front',name:'me.jpg',x:.01,height:.3},
  faceReferenceSide:{id:'ref-side',name:'side.jpg',x:-.02,height:.31}})

// Hair everywhere outside the face oval down to the image bottom (long);
// with bangs, also over the forehead above the brows.
function hairMask(pts,bangs){
  const width=200,height=200,data=new Uint8Array(width*height)
  const cx=(pts[234].x+pts[454].x)/2,rx=Math.abs(pts[454].x-pts[234].x)/2,top=pts[10].y,chin=pts[152].y,cy=(top+chin)/2,ry=(top-chin)/2
  const brow=Math.max(...[70,300].map(i=>pts[i].y))
  for(let v=0;v<height;v++)for(let u=0;u<width;u++){
    const x=(u+.5)/width-.5,y=.5-(v+.5)/height
    const outside=((x-cx)/rx)**2+((y-cy)/ry)**2>1&&Math.abs(x-cx)<rx*2.2
    data[v*width+u]=outside||bangs&&y>brow&&Math.abs(x-cx)<rx*.8?1:0
  }
  return {width,height,data}
}

function setup({styles,bangs=true,yaw=0,state={}}={}){
  const hairScene=scene(),base=face({height:.32,yaw})
  const points=base.points.map((p,i)=>hairScene.points[i]??p)
  const found={pose:null,face:{...base,points},hair:hairMask(points,bangs)}
  const s={engine:'epic',attachments:references(),head:{jaw:1},
    look:{skin:'#c',hairColor:'#4f392c',hair:'none',showHair:false,head:'scalp',shade:'clay'},angles:{},...state}
  const log=[],toasts=[],edits=[],calls=[]
  const ctx={s,loading:false,pending:null,motion:{active:false},fixed:false,dom:{busy:{textContent:''}},
    snapshot:()=>structuredClone(ctx.s),
    async task(_,fn){ctx.loading=true;try{return await fn()}finally{ctx.loading=false}},
    edit(write,phase,options){log.push('edit');edits.push(options);write(ctx.s)},
    restoreAssets:async()=>{log.push('restore')},notify:(...a)=>toasts.push(a),error:e=>{throw e}}
  const deps={decode:async()=>({image:{src:'b'},release(){}}),detect:async()=>found,locked:async()=>false,bodyHeight:()=>1.7,
    pixels:()=>paintHair(hairScene.pixels,found.hair),
    compute:async(_,[pair],isFace,scope,{base})=>({results:[],outcome:{state:base,placements:[[pair.key,{x:0,height:.3}]],changed:[]}}),
    appearance:async(_,state)=>({state,info:{skin:{changed:0}}}),
    hairStyles:async()=>styles,
    groomFor:async style=>{
      calls.push(style.id)
      return {groom:{cut:'custom',density:20000,strandOnly:true,pending:false},
        // A library pack without a strand asset (hair-studio/library.js readPackageHair: item may be null).
        item:style.id==='library:shadow-blonde'?wig:style.id==='library:meshless'?null:{id:'wig-'+style.id.slice(8),name:style.name+'.hair'}}
    },
    attachGroom:async(_,item)=>{log.push('attach:'+item.id)}}
  return {ctx,log,toasts,edits,calls,deps}
}
const drop=t=>matchImage(t.ctx,{name:'p.jpg',type:'image/jpeg'},t.deps)

test('a long fringed photo applies the installed library pack with its wig attachment in ONE edit; references stay byte-identical',async()=>{
  const t=setup({styles:[casual,bob,shadow]})
  const before=JSON.stringify(references())
  await drop(t)
  assert.equal(t.edits.length,1)
  assert.deepEqual(t.calls,['library:shadow-blonde'])
  const {look,attachments}=t.ctx.s
  assert.deepEqual(look.groom,{cut:'custom',density:20000,strandOnly:true,pending:false,
    title:'Shadow Blonde · Layered Waves',libraryId:'library:shadow-blonde',recentId:'',accent:'#34221a',rootColor:'#34221a'})
  assert.deepEqual({hair:look.hair,showHair:look.showHair,head:look.head,shade:look.shade,hairColor:look.hairColor},
    {hair:'studio',showHair:true,head:'none',shade:'studio',hairColor:'#34221a'})
  assert.deepEqual(attachments.groom,wig)
  assert.equal(JSON.stringify({faceReferenceFront:attachments.faceReferenceFront,faceReferenceSide:attachments.faceReferenceSide}),before)
  assert.deepEqual(Object.keys(attachments).sort(),['faceReferenceFront','faceReferenceSide','groom'])
  // The wig is on the studio before the edit draws it, and the studio is
  // re-synced with the committed state afterwards.
  assert.deepEqual(t.log,['attach:wig-sha256','edit','restore'])
  assert.match(t.toasts[0][0],/ · Hairstyle · Shadow Blonde · Layered Waves · Hair colour #34221a · /)
})

test('a library cut with no strand asset replaces a wig and drops its attachment, as the Hair panel does',async()=>{
  const meshless={source:'library',id:'library:meshless',name:'Meshless',length:'short',belowChin:.065,fringe:false}
  const t=setup({styles:[meshless],bangs:false,state:{
    attachments:{...references(),groom:{id:'old-wig',name:'Old.hair'}},
    look:{skin:'#c',hairColor:'#4f392c',hair:'studio',showHair:true,head:'none',shade:'studio',
      groom:{cut:'custom',density:20000,title:'Old',libraryId:'',recentId:''}}}})
  await drop(t)
  assert.equal(t.edits.length,1)
  assert.deepEqual(t.calls,['library:meshless'])
  // The old wig's attachment goes (index.js applyStep: else delete attachments.groom)...
  assert.deepEqual(t.ctx.s.attachments,references())
  assert.equal(t.ctx.s.look.groom.libraryId,'library:meshless')
  // ...and the studio is re-synced although there is no new wig to attach (wig: the old one is replaced).
  assert.deepEqual(t.log,['edit','restore'])
})

test('another library cut replaces a library wig with its own, as the Hair panel does',async()=>{
  const t=setup({styles:[casual,bob],bangs:false,state:{
    attachments:{...references(),groom:{id:'old-wig',name:'Old.hair'}},
    look:{skin:'#c',hairColor:'#4f392c',hair:'studio',showHair:true,head:'none',shade:'studio',
      groom:{cut:'custom',density:20000,title:'Old',libraryId:'',recentId:''}}}})
  await drop(t)
  assert.equal(t.edits.length,1)
  assert.deepEqual(t.ctx.s.attachments,{...references(),groom:{id:'wig-bob',name:'Bob.hair'}})
  assert.deepEqual([t.ctx.s.look.groom.cut,t.ctx.s.look.groom.libraryId],['custom','library:bob'])
  // The new wig is attached before the edit; the studio is re-synced after.
  assert.deepEqual(t.log,['attach:wig-bob','edit','restore'])
})

test('no installed style with bangs: the toast says so and names the downloadable pack, which is not applied',async()=>{
  const t=setup({styles:[casual,bob,{...shadow,installed:false}]})
  await drop(t)
  assert.deepEqual(t.calls,['library:bob'])
  assert.deepEqual(t.ctx.s.attachments.groom,{id:'wig-bob',name:'Bob.hair'})
  assert.deepEqual(t.log,['attach:wig-bob','edit','restore'])
  assert.match(t.toasts[0][0],/ · Hairstyle · Bob \(closest available; photo: long, fringe; no installed style has bangs; better match: Shadow Blonde · Layered Waves · download it in Settings → Packages\) · /)
})

test('nothing installed fits but a pack can be downloaded: the cut is skipped and the pack named',async()=>{
  const t=setup({styles:[{...shadow,installed:false}]})
  await drop(t)
  assert.deepEqual(t.calls,[])
  assert.equal(t.ctx.s.look.hair,'none')
  assert.match(t.toasts[0][0],/ · Hairstyle skipped · no installed style · Shadow Blonde · Layered Waves matches · download it in Settings → Packages · Hair colour #34221a · /)
})

test('a three-quarter face still takes a cut: the shade switch belongs to the hair step, not to appearance',async()=>{
  // No appearance step for a turned face, so 'look' is not allowed wholesale.
  const plan=planMatch(classify({face:face({height:.32,yaw:35})}))
  assert.deepEqual(plan.steps.map(s=>s.region).filter(r=>r==='appearance'||r==='hair'),['hair'])
  const t=setup({styles:[casual,bob,shadow],yaw:35})
  await drop(t)
  assert.equal(t.edits.length,1,JSON.stringify(t.toasts))
  assert.deepEqual([t.ctx.s.look.shade,t.ctx.s.look.groom.libraryId,t.ctx.s.attachments.groom],['studio','library:shadow-blonde',wig])
})

test('the merge guard lets the hair step write the groom attachment and nothing else under attachments',()=>{
  const p=planMatch(classify({face:face()}))
  const base={attachments:references(),look:{hair:'none',shade:'clay'}}
  const next=structuredClone(base)
  Object.assign(next.look,{hair:'studio',shade:'studio'})
  next.attachments.groom=wig
  assert.deepEqual(outsidePaths(base,next,p.allowedPaths,p.deniedPaths),[])
  next.attachments.faceReferenceFront.x=.5
  delete next.attachments.faceReferenceSide
  assert.deepEqual(outsidePaths(base,next,p.allowedPaths,p.deniedPaths),['attachments.faceReferenceFront.x','attachments.faceReferenceSide'])
  // Without a hair step the groom attachment is off limits too.
  const body=planMatch(classify({pose:null,face:null}))
  assert.deepEqual(outsidePaths(base,{...base,attachments:{...base.attachments,groom:wig}},['attachments.groom'],body.deniedPaths),['attachments.groom'])
})
