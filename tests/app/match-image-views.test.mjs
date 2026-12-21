import {test} from 'node:test'
import assert from 'node:assert/strict'
import {classify} from '../../src/app/match-image/classify.js'
import {planMatch} from '../../src/app/match-image/plan.js'
import {matchImage} from '../../src/app/match-image/index.js'
import {pickHairStyle} from '../../src/app/match-image/hair.js'
import {rowOf,aggregate,regionClass} from '../../scripts/qa/match-eval/measures.js'
import {pose,face} from './fixtures/match-image.mjs'

globalThis.window??=new EventTarget()

// A synthetic person segmentation (selfie multiclass categories: 0 background,
// 1 hair, 2 body skin, 3 face skin, 4 clothes) and the photo it labels,
// 200x260, in detect()'s frame. The head is an ellipse centred at (hx, .25),
// radii .09 x .11. view 'left' / 'right': face skin on that image side of the
// head, hair on the other; 'back': all hair; 'front': face skin in the middle
// with hair around the top. hairTo: the lowest hair y (hair hangs below the
// head as a band behind the neck). split moves the face-skin edge across the
// head (profile views); r scales the head.
const HAIR=[70,45,30],SKIN=[225,175,150],CLOTH=[40,60,120]
function person({view='left',hairTo=.16,hx=0,r=1,split=0,width=200,height=260}={}){
  const ratio=width/height,seg=new Uint8Array(width*height),data=new Uint8ClampedArray(width*height*4)
  const rx=.09*r,ry=.11*r,cy=.25
  for(let v=0;v<height;v++)for(let u=0;u<width;u++){
    const x=((u+.5)/width-.5)*ratio,y=.5-(v+.5)/height
    const inHead=((x-hx)/rx)**2+((y-cy)/ry)**2<=1
    let c=0
    if(inHead){
      const dx=(x-hx)/rx
      // From behind: the nape below the hairline is skin unless hair hangs over it.
      if(view==='back')c=y<cy-.5*ry&&!(Math.abs(x-hx)<.6*rx&&y>=hairTo)?2:1
      else if(view==='left')c=dx<split?3:1
      else if(view==='right')c=dx>-split?3:1
      else c=y>cy+.6*ry?1:3
    }else if(Math.abs(x-hx)<.6*rx&&y<cy&&y>=hairTo&&view!=='front')c=1   // hair hanging down the back
    else if(Math.abs(x-hx)<.25&&y<cy-ry*.9)c=4                           // shoulders and torso
    seg[v*width+u]=c
    data.set([...(c===1?HAIR:c===3||c===2?SKIN:c===4?CLOTH:[250,250,250]),255],4*(v*width+u))
  }
  return {segment:{width,height,data:seg},pixels:{width,height,data}}
}

test('a face whose oval holds no face skin is rejected (a face read on the back of a cap); a real one is kept',()=>{
  // The fixture face's oval spans the head centre; the back-of-head mask has
  // no face skin there, the front mask does.
  const f=face({height:.2,cy:.25})
  for(const [i,p] of [[10,{x:0,y:.35}],[152,{x:0,y:.15}],[234,{x:-.07,y:.25}],[454,{x:.07,y:.25}]])f.points[i]={...p,confidence:1}
  const back=classify({pose:pose({view:'back'}),face:f,segment:person({view:'back'}).segment})
  assert.equal(back.face,null)
  assert.equal(back.faceRejected.skin,0)
  // With the cap face gone, the mirrored shoulders read as a back view.
  assert.equal(back.view.angle,'Back')
  const front=classify({pose:pose(),face:f,segment:person({view:'front'}).segment})
  assert.equal(front.face.band,'front')
  assert.equal(front.faceRejected,null)
})

test('boundary: FACE_SKIN_MIN 0.25 (an oval 0.35 face skin is kept, 0.18 is rejected)',()=>{
  // A round oval at the head centre over a mask whose face skin covers the
  // left `width` fraction of its span (0.4 → 0.353 of its area, 0.24 → ~0.18).
  const f=face({height:.2,cy:.25})
  const oval=[10,338,297,332,284,251,389,356,454,323,361,288,397,365,379,378,400,377,152,148,176,149,150,136,172,58,132,93,234,127,162,21,54,103,67,109]
  oval.forEach((id,i)=>{const t=i/oval.length*2*Math.PI;f.points[id]={x:.05*Math.sin(t),y:.25+.05*Math.cos(t),confidence:1}})
  const at=width=>{
    const {segment}=person({view:'back'})
    const ratio=segment.width/segment.height
    for(let v=0;v<segment.height;v++)for(let u=0;u<segment.width;u++){
      const x=((u+.5)/segment.width-.5)*ratio
      if(x<-.05+.1*width&&segment.data[v*segment.width+u])segment.data[v*segment.width+u]=3
    }
    return classify({pose:null,face:f,segment})
  }
  assert.notEqual(at(.4).face,null)
  const rejected=at(.24)
  assert.equal(rejected.face,null)
  assert.ok(rejected.faceRejected.skin>.15&&rejected.faceRejected.skin<.21,'share '+rejected.faceRejected.skin)
})

test('no face, no pose, a head showing face skin on one side: a side-on person, hair fitted as a Side view facing that way',()=>{
  for(const [view,side] of [['left','Left'],['right','Right']]){
    const c=classify({pose:null,face:null,segment:person({view}).segment})
    assert.equal(c.person,true)
    assert.equal(c.head.view,'profile')
    assert.deepEqual(c.hairView,{angle:'Side',side})
    const plan=planMatch(c,{engine:'epic'})
    assert.deepEqual(plan.steps,[{region:'hair',view:'Side',side}])
    assert.ok(plan.allowedPaths.includes('look.hairColor'))
    assert.deepEqual(plan.notes,['Face shape skipped · side-on head'])
  }
})

test('back view: mirrored shoulders and a head without face skin → body Back plus the hair; no pose → nothing (a furry animal is not a person)',()=>{
  const c=classify({pose:pose({view:'back'}),face:null,segment:person({view:'back'}).segment})
  assert.deepEqual(c.hairView,{angle:'Back',side:null})
  assert.deepEqual(planMatch(c,{engine:'epic'}).steps.map(s=>s.region+(s.view?':'+s.view:'')),['body','hair:Back'])
  const animal=classify({pose:null,face:null,segment:person({view:'back'}).segment})
  assert.equal(animal.person,false)
  assert.equal(animal.hairView,null)
  assert.deepEqual(planMatch(animal,{engine:'epic'}).steps,[])
})

const stepsOf=c=>planMatch(c,{engine:'epic'}).steps.map(s=>s.region+(s.view?':'+s.view:''))
test('contradictions and small heads get no hair: a side-on head on a Back body; a head below MIN_HEAD_AREA 0.005',()=>{
  assert.deepEqual(stepsOf(classify({pose:pose({view:'back'}),face:null,segment:person({view:'left'}).segment})),['body'])
  // Head area ≈ 0.0405 r² of the photo: r .3 → 0.0036, r .42 → 0.0071.
  const small=classify({pose:null,face:null,segment:person({view:'left',r:.3,hairTo:.25}).segment})
  const big=classify({pose:null,face:null,segment:person({view:'left',r:.42,hairTo:.25}).segment})
  assert.deepEqual([stepsOf(small),small.person],[[],false])
  assert.deepEqual([stepsOf(big),big.person],[['hair:Side'],true])
  assert.equal(small.head.reason,'head too small')
})

test('boundary: BACK_SKIN 0.3 (face-skin share 0.22 reads as a back head, 0.40 as side-on)',()=>{
  const at=(split,p)=>classify({pose:p,face:null,segment:person({view:'right',split,hairTo:.25}).segment})
  // On a Back body: the back head adds its hair; the side-on head contradicts it.
  assert.deepEqual(stepsOf(at(-.45,pose({view:'back'}))),['body','hair:Back'])
  assert.deepEqual(stepsOf(at(-.15,pose({view:'back'}))),['body'])
  // Without a pose: only the side-on head is a person.
  assert.deepEqual(stepsOf(at(-.45,null)),[])
  assert.deepEqual(stepsOf(at(-.15,null)),['hair:Side'])
  const low=at(-.45,null).head.blob.faceShare,high=at(-.15,null).head.blob.faceShare
  assert.ok(low>.19&&low<.25,'low '+low)
  assert.ok(high>.36&&high<.44,'high '+high)
})

test('a head of face skin only (no hair beside it) is not read as side-on; a face that was accepted keeps the head unread',()=>{
  const {segment}=person({view:'left',split:2,hairTo:.25})
  const bare=classify({pose:null,face:null,segment})
  assert.deepEqual([bare.person,bare.hairView,stepsOf(bare)],[false,null,[]])
  // Beside an accepted face the segmenter's head is not read: the face fits own the hair.
  const f=face({height:.2,cy:.25})
  const withFace=classify({pose:null,face:f,segment:person({view:'front'}).segment})
  assert.equal(withFace.face.band,'front')
  assert.deepEqual([withFace.head,withFace.hairView],[null,null])
  assert.ok(!planMatch(withFace,{engine:'epic'}).steps.some(s=>s.view))
})

test('a backlit side-on silhouette (no face skin) on a body read Side gets its hair as a Side view',()=>{
  const c=classify({pose:pose({view:'side'}),face:null,segment:person({view:'back'}).segment})
  assert.equal(c.view.angle,'Side')
  assert.deepEqual(c.hairView,{angle:'Side',side:null})
})

// ---- matchImage end to end ----
function editor(s){
  const log={edits:[],toasts:[]}
  const ctx={s,loading:false,pending:null,motion:{active:false},fixed:false,dom:{busy:{textContent:''}},
    snapshot:()=>structuredClone(ctx.s),
    async task(_,fn){ctx.loading=true;try{return await fn()}finally{ctx.loading=false}},
    edit(write,phase,options){log.edits.push(options);write(ctx.s)},notify:(...a)=>log.toasts.push(a)}
  return {ctx,log}
}
function run(found,pixels){
  const {ctx,log}=editor({engine:'epic',attachments:{},head:{jaw:1},look:{skin:'#c',hairColor:'#4f392c',hair:'none',showHair:false,head:'scalp',shade:'clay'},angles:{},targets:{t:1}})
  const calls=[]
  const deps={decode:async()=>({image:{src:'p'},release(){}}),detect:async()=>found,locked:async()=>false,bodyHeight:()=>1.7,
    pixels:()=>pixels,
    compute:async(_,[pair],isFace,scope,{base})=>{calls.push('compute:'+pair.angle);return {results:[],outcome:{state:base,placements:[],changed:[]}}},
    hairStyles:async()=>[['crop','Short Casual','short'],['bob','Bob Straight','medium'],['long','Long','long']]
      .map(([key,name,length])=>({source:'library',id:'library:'+key,name,length,fringe:false})),
    groomFor:async style=>{calls.push(style.id);return {groom:{cut:'custom',density:20000,strandOnly:true,pending:false},item:{id:'wig-'+style.id.slice(8),name:style.name+'.hair'}}},
    attachGroom:async()=>{}}
  return {ctx,log,calls,deps}
}

test('a side-on photo neither landmark model reads: hair colour and a cut from the segmented head, ONE edit, nothing else written',async()=>{
  const {segment,pixels}=person({view:'left',hairTo:.16})
  const t=run({pose:null,face:null,hair:null,segment,error:'No clear pose'},pixels)
  await matchImage(t.ctx,{name:'p.jpg',type:'image/jpeg'},t.deps)
  assert.equal(t.log.edits.length,1)
  assert.deepEqual(t.calls,['library:crop'])
  assert.equal(t.ctx.s.look.hairColor,'#462d1e')
  assert.equal(t.ctx.s.look.hair,'studio')
  assert.deepEqual(t.ctx.s.head,{jaw:1})
  assert.deepEqual(t.ctx.s.targets,{t:1})
  assert.match(t.log.toasts[0][0],/^Side photo · Hairstyle · Short Casual · Hair colour #462d1e · Face shape skipped · side-on head · Undo to restore$/)
})

test('a back photo: body fitted as Back, then the hair; long hair past the shoulders picks the long cut',async()=>{
  // Pose ears at y .25 and shoulders at y .1; the hair hangs to y -.1.
  const p=pose({view:'back'})
  for(const k of [7,8])p.points[k]={...p.points[k],y:.25,confidence:.9}
  for(const k of [11,12])p.points[k]={...p.points[k],y:.1}
  const {segment,pixels}=person({view:'back',hairTo:-.1})
  const t=run({pose:p,face:null,hair:null,segment},pixels)
  await matchImage(t.ctx,{name:'p.jpg',type:'image/jpeg'},t.deps)
  assert.deepEqual(t.calls,['compute:Back','library:long'])
  assert.equal(t.ctx.s.look.hairColor,'#462d1e')
  assert.match(t.log.toasts[0][0],/^Back photo · .*Hairstyle · Long · Hair colour #462d1e · Face not visible · turned away · /)
})

test('without the person segmenter nothing changes for a side-on photo: the old "no person" error',async()=>{
  const t=run({pose:null,face:null,hair:null,segment:null,error:'No clear pose'},null)
  await matchImage(t.ctx,{name:'p.jpg',type:'image/jpeg'},t.deps)
  assert.equal(t.log.edits.length,0)
  assert.match(t.log.toasts[0][0],/Side-on and turned-away heads are not detected/)
})

test('boundary: VIEW_HAIR_MIN 0.1 (a sliver of hair, coverage 0.066, is not read; 0.142 is)',async()=>{
  const at=async split=>{
    const {segment,pixels}=person({view:'left',split,hairTo:.25})
    const t=run({pose:null,face:null,hair:null,segment},pixels)
    await matchImage(t.ctx,{name:'p.jpg',type:'image/jpeg'},t.deps)
    return t
  }
  const sliver=await at(.8),some=await at(.7)
  assert.deepEqual([sliver.log.edits.length,sliver.calls],[0,[]])
  assert.match(sliver.log.toasts[0][0],/^Side photo · Hair colour skipped · too little hair in view · Face shape skipped · side-on head · Nothing changed$/)
  assert.deepEqual([some.log.edits.length,some.calls],[1,['library:crop']])
})

test('hair the colour of the skin is not written as hair colour (a covered or bald head), as on a front photo',async()=>{
  const {segment,pixels}=person({view:'left'})
  for(let i=0;i<segment.data.length;i++)if(segment.data[i]===1)pixels.data.set(SKIN,4*i)
  const t=run({pose:null,face:null,hair:null,segment},pixels)
  await matchImage(t.ctx,{name:'p.jpg',type:'image/jpeg'},t.deps)
  assert.equal(t.ctx.s.look.hairColor,'#4f392c')
  assert.deepEqual(t.calls,['library:crop'])
  assert.match(t.log.toasts[0][0],/Hair colour skipped · hair too close to the skin colour \(covered or bald head\?\)/)
})

// ---- hair length on a side-on or turned-away head ----
test('view hair length: ears place the chin (0.68 head units below them); short, medium and long overshoot their bounds',async()=>{
  // Head top y .36, ears y .25: unit .11, chin y .175, face height .125.
  // Shoulders y .1. Hair ends: at the nape .195 (above the chin: short),
  // .14 (0.28 face heights below the chin: medium), .05 (below the shoulders: long).
  const lengths={}
  for(const [to,name] of [[.25,'short'],[.14,'medium'],[.05,'long']]){
    const p=pose({view:'back'})
    for(const k of [7,8])p.points[k]={...p.points[k],y:.25,confidence:.9}
    for(const k of [11,12])p.points[k]={...p.points[k],y:.1}
    const {segment,pixels}=person({view:'back',hairTo:to})
    const t=run({pose:p,face:null,hair:null,segment},pixels)
    await matchImage(t.ctx,{name:'p.jpg',type:'image/jpeg'},t.deps)
    lengths[name]=t.calls.at(-1)
  }
  assert.deepEqual(lengths,{short:'library:crop',medium:'library:bob',long:'library:long'})
})

test('view hair measure: where the chin and the face height land (ears path and face-skin path)',async()=>{
  const {headBlob,measureViewHair}=await import('../../src/app/match-image/views.js')
  const near=(a,b,eps)=>assert.ok(Math.abs(a-b)<=eps,`${a} != ${b}`)
  // Ears path. Head top .36, ears .25: unit .11 → chin .175, face height .1254;
  // hair to y .14 → 0.28 face heights below the chin.
  const p=pose({view:'back'})
  for(const k of [7,8])p.points[k]={...p.points[k],y:.25,confidence:.9}
  const back=person({view:'back',hairTo:.14}).segment
  const m=measureViewHair(back,headBlob(back),p.points)
  assert.equal(m.from,'ears')
  near(m.belowChin,.28,.03)
  // Face-skin path (no pose): face skin ends at the head bottom y .14, top .36:
  // unit .22/1.68 → face height .149, chin .14; hair to y .1 → 0.27.
  const side=person({view:'left',hairTo:.1}).segment
  const s=measureViewHair(side,headBlob(side),null)
  assert.equal(s.from,'face skin')
  near(s.belowChin,.27,.03)
})

test('style pick without a visible forehead (fringe null): no style is preferred for its fringe; the reach decides',()=>{
  const styles=[{id:'a',name:'Long bangs',length:'long',fringe:true,belowChin:1.6},{id:'b',name:'Long plain',length:'long',fringe:false,belowChin:3}]
  const pick=pickHairStyle({confident:true,length:'long',fringe:null,belowChin:1.5,reachesBottom:false},styles)
  assert.equal(pick.id,'a')
  assert.equal(pick.exact,true)
  assert.deepEqual(pick.differs,[])
  // A visible plain forehead still rules out the bangs.
  assert.equal(pickHairStyle({confident:true,length:'long',fringe:0,belowChin:1.5,reachesBottom:false},styles).id,'b')
})

// ---- evaluation harness ----
test('eval: a side-on or back head read from the segmenter scores as profile/back; the view hair colour is scored against the photo',()=>{
  const base={image:{key:'k',labels:[],expect:{region:'profile'}},planned:['hair'],steps:[{region:'hair'}],
    classified:{person:true,regions:{},face:null,view:null,hairView:{angle:'Side',side:'Left'}}}
  const region=rowOf(base).score.region
  assert.deepEqual([region.got,region.ok],['profile',true])
  // The single priority label too (page.js records it per row).
  assert.equal(regionClass(base.classified,[{region:'hair'}]),'profile')
  assert.equal(regionClass({...base.classified,hairView:{angle:'Back'}},[{region:'hair'}]),'back')
  const back=rowOf({...base,image:{...base.image,expect:{region:'back'}},classified:{...base.classified,view:{angle:'Back'},hairView:{angle:'Back'}},planned:['body','hair']})
  assert.equal(back.score.region.ok,true)
  const row=rowOf({...base,viewHair:{photo:{lab:[30,5,10]},render:{lab:[33,5,6]},base:{lab:[15,1,1]}}}).score
  assert.equal(row.viewHair.dE,5)
  assert.equal(row.viewHairBase.dL,-15)
  // Headwear voids the hair measures, as for the front hair.
  const capped=rowOf({...base,image:{...base.image,labels:['headwear']},viewHair:{photo:{lab:[30,5,10]},render:{lab:[33,5,6]}}})
  assert.deepEqual(capped.flags,['headwear'])
  const plain=rowOf({...base,viewHair:{photo:{lab:[30,5,10]},render:{lab:[33,5,6]}}})
  assert.deepEqual([aggregate([capped])['viewHair.dE'],aggregate([plain])['viewHair.dE']].map(a=>[a.n,a.excluded]),[[0,1],[1,0]])
})
