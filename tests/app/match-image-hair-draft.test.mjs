// The photo match's drafted hairstyle (hair-draft.js): the scanner ported from
// upstream's scripts/fit/photo-hair.py, the design it hands the Hair Studio,
// and the hair step's choice between the draft and a library fallback.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {percentile,scanHair,draftDesign,draftReason} from '../../src/app/match-image/hair-draft.js'
import {matchImage} from '../../src/app/match-image/index.js'
import {face,scene,paintHair} from './fixtures/match-image.mjs'

globalThis.window??=new EventTarget()

test('percentile interpolates linearly, as numpy.percentile does',()=>{
  // numpy.percentile([1,2,3,4],[2,98,50]) = [1.06, 3.94, 2.5]
  assert.equal(+percentile([4,1,3,2],2).toFixed(6),1.06)
  assert.equal(+percentile([4,1,3,2],98).toFixed(6),3.94)
  assert.equal(percentile([4,1,3,2],50),2.5)
})

// An 800 x 800 photo (no shrink). Outer eye corners 92 px apart about (400,
// 400), so 1 px = 1 mm, the scalp centre 9 mm above the eye line. Hair fills
// u 300..499, v 250..599: x -100..99 mm, y 141..-208 mm.
const W=800,H=800
const at=(u,v)=>({x:u/H-.5*W/H,y:.5-v/H})
function pointsAt(){
  const p=[];p[33]=at(354,400);p[263]=at(446,400);p[1]=at(400,450);return p
}
function rect(u0,u1,v0,v1){
  const data=new Uint8Array(W*H)
  for(let v=v0;v<=v1;v++)for(let u=u0;u<=u1;u++)data[v*W+u]=1
  return {width:W,height:H,data}
}
const brown={width:W,height:H,data:new Uint8ClampedArray(W*H*4).map((_,i)=>[120,80,40,255][i%4])}

test('scan: outline rows, tips, lift, family and swatches, hand-computed for a rectangle of hair',()=>{
  const {spec,warnings}=scanHair(rect(300,499,250,599),pointsAt(),brown)
  // Each row: the 2nd and 98th percentiles of x within 4 mm of the level, -96.02 and 95.02.
  const rows=[];for(let y=110;y>=-210;y-=20)rows.push([y,-96,95])
  assert.deepEqual(spec,{family:'layers',front:rows,color:'#785028',accent:'#785028',rootColor:'#785028',
    // 99th percentile of y is 138: lift 138-111 = 27. Tips: 0.8th percentile of y per side, -206.
    lift:27,ends:[-206,-206]})
  assert.deepEqual(warnings,[])
})

test('scan: the family follows the shorter tip (crop above -82 mm, bob above -175 mm)',()=>{
  // Hair down to v 450 (y -59): crop, and a crop has no ends.
  const crop=scanHair(rect(300,499,250,450),pointsAt(),brown).spec
  assert.equal(crop.family,'crop');assert.equal('ends' in crop,false)
  // Down to v 550 (y -159): bob.
  assert.equal(scanHair(rect(300,499,250,550),pointsAt(),brown).spec.family,'bob')
})

test('scan: refuses a small face, too little hair and a missing side, with the script\'s reasons',()=>{
  const small=pointsAt()
  small[33]=at(380,400);small[263]=at(420,400)
  assert.throws(()=>scanHair(rect(300,499,250,599),small,brown),/upright frontal crop/)
  assert.throws(()=>scanHair(rect(300,310,250,270),pointsAt(),brown),/Too little visible hair/)
  assert.throws(()=>scanHair(rect(400,499,250,599),pointsAt(),brown),/One side is missing/)
})

test('design: an open front without photo bangs, a wispy fringe with them; rows capped at 32',()=>{
  const spec={family:'bob',front:Array.from({length:40},(_,i)=>[100-i*5,-90,90]),ends:[-150,-150]}
  const open=draftDesign(spec,{fringe:false})
  assert.equal(open.fringe,'open');assert.equal(open.front.length,32);assert.equal(open.name,'Photo draft')
  assert.equal(draftDesign(spec,{fringe:true}).fringe,'wispy')
  assert.equal(spec.front.length,40)
})

// ---- The hair step's choice ----
function maskFor(pts){
  const width=200,height=200,data=new Uint8Array(width*height)
  const cx=(pts[234].x+pts[454].x)/2,rx=Math.abs(pts[454].x-pts[234].x)/2,top=pts[10].y,chin=pts[152].y,cy=(top+chin)/2,ry=(top-chin)/2
  for(let v=0;v<height;v++)for(let u=0;u<width;u++){
    const x=(u+.5)/width-.5,y=.5-(v+.5)/height
    data[v*width+u]=((x-cx)/rx)**2+((y-cy)/ry)**2>1&&Math.abs(x-cx)<rx*2.2?1:0
  }
  return {width,height,data}
}
function harness({draft,styles=[],engine='epic',during,shell=false,paint,look,warnings=[]}={}){
  const hairScene=scene(),base=face({height:.32})
  const pts=base.points.map((p,i)=>hairScene.points[i]??p)
  const found={pose:null,face:{...base,points:pts},hair:maskFor(pts)}
  const log={edits:[],toasts:[],designs:[],groomFor:[],persisted:0}
  const ctx={s:{engine,attachments:{},head:{jaw:1},look:look??{skin:'#c',hairColor:'#4f392c',hair:'none',showHair:false,head:'scalp',shade:'clay'},angles:{}},
    loading:false,pending:null,motion:{active:false},fixed:false,dom:{busy:{textContent:''}},
    snapshot:()=>structuredClone(ctx.s),async task(_,fn){ctx.loading=true;try{return await fn()}finally{ctx.loading=false}},
    edit(write,phase,options){log.edits.push(options);write(ctx.s)},notify:(...a)=>log.toasts.push(a)}
  const deps={decode:async()=>({image:{src:'b'},release(){}}),detect:async()=>found,locked:async()=>false,bodyHeight:()=>1.7,
    pixels:()=>paintHair(hairScene.pixels,found.hair,paint?.(hairScene.pixels)),
    compute:async(_,[pair],isFace,scope,{base})=>({results:[],outcome:{state:base,placements:[[pair.key,{x:0,height:.3}]],changed:[]}}),
    appearance:async(_,state)=>({state,info:{skin:{changed:0}}}),
    hairStyles:async()=>styles,
    groomFor:async style=>{log.groomFor.push(style.id);return {groom:{cut:'custom',density:20000},item:{id:'pack-'+style.id,name:style.name}}},
    attachGroom:async()=>{},
    scanHair:()=>({spec:{family:'bob',front:[[0,-90,90]],ends:[-150,-150],color:'#202020'},warnings}),
    draftHair:async design=>{log.designs.push(design);await during?.(ctx);if(draft instanceof Error)throw draft
      return {groom:{cut:'custom',strandOnly:true,density:20000,...shell?{shellTint:true}:{}},color:'#202020',item:{id:'draft-asset',name:'Photo draft'},name:'Photo draft',fibers:new Float32Array(0),
        persist:async()=>{log.persisted++}}}}
  return {ctx,log,deps}
}
const fringed={source:'library',id:'library:fringed',name:'Fringed',length:'long',fringe:true,installed:true}
const open={source:'library',id:'library:open',name:'Open',length:'long',fringe:false,installed:true}

test('the hair step applies the drafted cut and its strand asset, with the photo\'s colour, and no library pack',async()=>{
  const t=harness({draft:null,styles:[fringed]})
  await matchImage(t.ctx,{name:'p.jpg',type:'image/jpeg'},t.deps)
  assert.equal(t.log.edits.length,1)
  assert.deepEqual(t.log.groomFor,[])
  // The photo shows no bangs (measureHair fringe below FRINGE): an open front.
  assert.deepEqual(t.log.designs.map(d=>[d.family,d.fringe,d.name]),[['bob','open','Photo draft']])
  const {look,attachments}=t.ctx.s
  assert.deepEqual([look.hair,look.groom.title,look.groom.strandOnly,look.groom.libraryId],['studio','Photo draft',true,''])
  assert.deepEqual(attachments.groom,{id:'draft-asset',name:'Photo draft'})
  // The drafted strand asset is stored once, at the commit.
  assert.equal(t.log.persisted,1)
  assert.match(t.log.toasts[0][0],/ · Hairstyle · Photo draft · Hair colour #/)
  // The look keeps the sampled photo colour; the shell correction is the strand renderer's (shell-tint.js).
  const sampled=t.log.toasts[0][0].match(/Hair colour (#[0-9a-f]{6})/)[1]
  assert.equal(look.hairColor,sampled)
  assert.deepEqual([look.groom.accent,look.groom.rootColor],[sampled,sampled])
})

test('hair the photo crops: the scan warns, and the drop toast says the drafted length may be short',async()=>{
  // Hair down to the photo's bottom row (v 799): the scanner flags it; one row short of the edge it does not.
  assert.deepEqual(scanHair(rect(300,499,250,H-1),pointsAt(),brown).warnings,['cropped hair'])
  assert.deepEqual(scanHair(rect(300,499,250,H-2),pointsAt(),brown).warnings,[])
  const t=harness({draft:null,styles:[open],warnings:['cropped hair']})
  await matchImage(t.ctx,{name:'p.jpg',type:'image/jpeg'},t.deps)
  assert.equal(t.ctx.s.look.groom.title,'Photo draft')
  assert.match(t.log.toasts[0][0],/ · Hairstyle · Photo draft \(hair cut off by the photo edge; length may be short\) · Hair colour #/)
  // A library fallback never carries the draft's warning (it measured nothing at the edge).
  const fallback=harness({draft:Error('One side is missing.'),styles:[open],warnings:['cropped hair']})
  await matchImage(fallback.ctx,{name:'p.jpg',type:'image/jpeg'},fallback.deps)
  assert.match(fallback.log.toasts[0][0],/ · Hairstyle · Open \(draft skipped: one side of the hair not visible\) · /)
})

test('a refused draft falls back to a library style, never one with a fringe over a bare forehead; else no change',async()=>{
  // Only a fringed style installed (as here, Shadow Blonde) and no bangs in the photo: the hair is left as it was.
  const alone=harness({draft:Error('Use a larger, upright frontal crop or measure the rows by hand.'),styles:[fringed]})
  await matchImage(alone.ctx,{name:'p.jpg',type:'image/jpeg'},alone.deps)
  assert.equal(alone.log.designs.length,1)
  assert.deepEqual(alone.log.groomFor,[])
  assert.equal(alone.ctx.s.look.hair,'none')
  assert.match(alone.log.toasts[0][0],/ · Hairstyle skipped · photo not upright and frontal · /)
  // Control: an unfringed style is still picked, and keeps the sampled colour as is.
  const both=harness({draft:Error('One side is missing.'),styles:[fringed,open]})
  await matchImage(both.ctx,{name:'p.jpg',type:'image/jpeg'},both.deps)
  assert.deepEqual(both.log.groomFor,['library:open'])
  assert.equal(both.ctx.s.look.groom.title,'Open')
  assert.match(both.log.toasts[0][0],/ · Hairstyle · Open \(draft skipped: one side of the hair not visible\) · /)
  assert.equal(both.ctx.s.look.hairColor,both.log.toasts[0][0].match(/Hair colour (#[0-9a-f]{6})/)[1])
})

test('the draft no longer depends on the research-hair preference (a drop draft is not research hair)',async()=>{
  const t=harness({draft:null,styles:[open]})
  await matchImage(t.ctx,{name:'p.jpg',type:'image/jpeg'},t.deps)
  assert.equal(t.log.designs.length,1)
  assert.deepEqual(t.log.groomFor,[])
  assert.equal('researchHidden' in (await import('../../src/app/match-image/index.js')).defaults,false)
})

test('draft reasons in the toast\'s words',()=>{
  assert.equal(draftReason('Use a larger, upright frontal crop or measure the rows by hand.'),'photo not upright and frontal')
  assert.equal(draftReason('Too little visible hair for a reliable outline.'),'too little hair to draft')
  assert.equal(draftReason('One side is missing. Set the two ends manually.'),'one side of the hair not visible')
  assert.equal(draftReason('Use one front face.'),'no single front face')
  assert.equal(draftReason('boom'),'hair draft failed')
})

test('a character that is not a MetaHuman: no draft, no library cut, no wig; the toast says why',async()=>{
  const t=harness({draft:null,styles:[open],engine:'momentum'})
  await matchImage(t.ctx,{name:'p.jpg',type:'image/jpeg'},t.deps)
  assert.deepEqual([t.log.designs.length,t.log.groomFor.length,t.log.persisted],[0,0,0])
  assert.equal(t.ctx.s.look.hair,'none')
  assert.equal(t.ctx.s.attachments.groom,undefined)
  assert.match(t.log.toasts[0][0],/ · Hairstyle skipped · this character has no hair · /)
})

test('Escape during the draft cancels the match: nothing committed, no asset stored',async()=>{
  // Node's EventTarget keeps a capture listener after removeEventListener(type,f,true) (node 24),
  // so earlier matches' Escape listeners would swallow this one: give this match a fresh window.
  globalThis.window=new EventTarget()
  const escape=()=>window.dispatchEvent(Object.assign(new Event('keydown'),{key:'Escape'}))
  const t=harness({draft:null,styles:[open],during:escape})
  const before=structuredClone(t.ctx.s)
  await matchImage(t.ctx,{name:'p.jpg',type:'image/jpeg'},t.deps)
  assert.equal(t.log.designs.length,1)
  assert.deepEqual(t.log.edits,[])
  assert.equal(t.log.persisted,0)
  assert.deepEqual(t.ctx.s,before)
  assert.deepEqual(t.log.toasts.map(a=>a[0]),['Photo match cancelled.'])
})

test('a re-match whose colour is refused corrects the new shell only when the previous look colour was a true sample',async()=>{
  // Hair painted in the face's own colour: hairColor refuses (too close to the skin), the draft still runs.
  const skin=({data,width,height})=>{const i=4*(Math.floor(height/2)*width+Math.floor(width/2));return [data[i],data[i+1],data[i+2]]}
  const before=shellTint=>({skin:'#c',hairColor:'#6b5a4f',hair:'studio',showHair:true,head:'none',shade:'studio',
    groom:{cut:'custom',strandOnly:true,density:20000,title:'Photo draft',...shellTint?{shellTint:true}:{}}})
  const run=async look=>{
    const t=harness({draft:null,shell:true,paint:skin,look})
    await matchImage(t.ctx,{name:'p.jpg',type:'image/jpeg'},t.deps)
    assert.match(t.log.toasts[0][0],/ · Hairstyle · Photo draft · Hair colour skipped · hair too close to the skin colour/)
    return t.ctx.s.look
  }
  // A project drafted before this change: its look colour is the already-corrected tint. Drawn as stored.
  const old=await run(before(false))
  assert.deepEqual([old.hairColor,old.groom.title,old.groom.shellTint],['#6b5a4f','Photo draft',undefined])
  // A designed shell's look colour is a true sample: the new shell keeps its correction.
  const shell=await run(before(true))
  assert.deepEqual([shell.hairColor,shell.groom.title,shell.groom.shellTint],['#6b5a4f','Photo draft',true])
  // Control: with a sampled colour the new shell is corrected whatever came before.
  const t=harness({draft:null,shell:true,look:before(false)})
  await matchImage(t.ctx,{name:'p.jpg',type:'image/jpeg'},t.deps)
  assert.equal(t.ctx.s.look.groom.shellTint,true)
  assert.notEqual(t.ctx.s.look.hairColor,'#6b5a4f')
})

// 12-5-13 lattice. The eye line has 12 steps of 13 px = 92 mm.
// Sparse coloured samples make a mask/RGB indexing mismatch observable.
function tilted(sign=1){
  const mask={width:W,height:H,data:new Uint8Array(W*H)}
  const pixels={width:W,height:H,data:new Uint8ClampedArray(W*H*4)}
  const xy=(i,j)=>[365+12*i-sign*5*j,399+sign*5*i+12*j]
  const pts=[]
  const eye=i=>{const [u,v]=xy(i,0);return at(u,v+.25)}
  pts[33]=eye(-6);pts[263]=eye(6);pts[1]=at(...xy(0,8))
  for(let i=-12;i<=12;i++)for(let j=-18;j<=25;j++){
    const [u,v]=xy(i,j),k=v*W+u
    mask.data[k]=1
    pixels.data.set([120,80,40,255],4*k)
  }
  return {mask,pixels,pts}
}

test('scan: both roll directions put hair, pigment and nose in the eye frame',()=>{
  for(const sign of [-1,1]){
    const {mask,pixels,pts}=tilted(sign)
    const result=scanHair(mask,pts,pixels)
    // Two lattice rows at the crown retain ±92. Single rows trim to ±88.32.
    assert.deepEqual(result.spec.front.filter(([y])=>[110,50,-10,-70,-170].includes(y)),
      [[110,-92,92],[50,-88,88],[-10,-88,88],[-70,-88,88],[-170,-88,88]])
    assert.deepEqual(result.spec.ends,[-200,-200])
    assert.equal(result.spec.lift,18)
    assert.equal(result.spec.color,'#785028')
    assert.deepEqual(result.warnings,[])
    const retry=pts.slice()
    retry[33]=pts[263];retry[263]=pts[33]
    assert.deepEqual(scanHair(mask,retry,pixels),result)
    // Centred in the image axes, but 40 px off in the levelled frame.
    pts[1]=at(365,503)
    assert.throws(()=>scanHair(mask,pts,pixels),/upright frontal crop/)
  }
})

test('scan: at 20 degrees only a source edge means cropped hair',()=>{
  const t=20*Math.PI/180,p=[]
  p[33]=at(400-46*Math.cos(t),400-46*Math.sin(t))
  p[263]=at(400+46*Math.cos(t),400+46*Math.sin(t))
  p[1]=at(400-55*Math.sin(t),400+55*Math.cos(t))
  const mask=rect(300,499,250,599)
  // (190,790) levels to y > 800 but is fully observed in the photo.
  mask.data[790*W+190]=1
  assert.deepEqual(scanHair(mask,p,brown).warnings,[])
  mask.data[799*W+190]=1
  assert.deepEqual(scanHair(mask,p,brown).warnings,['cropped hair'])
})

test('scan: reject excessive roll even with a centred nose and plenty of hair',()=>{
  for(const degrees of [25.9,26.1,30,-30]){
    const t=degrees*Math.PI/180,p=[]
    p[33]=at(400-46*Math.cos(t),400-46*Math.sin(t))
    p[263]=at(400+46*Math.cos(t),400+46*Math.sin(t))
    p[1]=at(400-55*Math.sin(t),400+55*Math.cos(t))
    const scan=()=>scanHair(rect(300,499,250,799),p,brown)
    if(degrees===25.9)assert.deepEqual(scan().warnings,['cropped hair'])
    else assert.throws(scan,/upright frontal crop/)
  }
})

test('scan: zero-roll spec and crop warning retain the original serialized bytes',()=>{
  const scan=scanHair(rect(300,499,250,799),pointsAt(),brown)
  assert.equal(JSON.stringify(scan),'{"spec":{"family":"layers","front":[[110,-96,95],[90,-96,95],[70,-96,95],[50,-96,95],[30,-96,95],[10,-96,95],[-10,-96,95],[-30,-96,95],[-50,-96,95],[-70,-96,95],[-90,-96,95],[-110,-96,95],[-130,-96,95],[-150,-96,95],[-170,-96,95],[-190,-96,95],[-210,-96,95],[-230,-96,95],[-250,-96,95],[-270,-96,95],[-290,-96,95],[-310,-96,95],[-330,-96,95],[-350,-96,95],[-370,-96,95],[-390,-96,95],[-410,-96,95]],"color":"#785028","accent":"#785028","rootColor":"#785028","lift":25,"ends":[-404,-404]},"warnings":["cropped hair"]}')
})
