import {test} from 'node:test'
import assert from 'node:assert/strict'
import {matchImage} from '../../src/app/match-image/index.js'
import {diffPaths,allowedPath,outsidePaths} from '../../src/app/match-image/diff.js'
import {headlessPair} from '../../src/app/match-image/pair.js'
import {viewportPhotoDrop,isImageFile} from '../../src/app/match-image/drop.js'
import {applyAlign} from '../../src/app/auto-align/apply.js'
import {observedKeys,coversLimbs} from '../../src/app/auto-align/visible.js'
import {planMatch} from '../../src/app/match-image/plan.js'
import {classify} from '../../src/app/match-image/classify.js'
import {pose,face,fullBodyFace,scene} from './fixtures/match-image.mjs'

globalThis.window??=new EventTarget()

const project=()=>({engine:'epic',name:'Test',attachments:{referenceFront:{name:'f',x:0,y:0,height:1.8,flip:false}},
  head:{jaw:1,brow:2},look:{skin:1},angles:{head:[0,0,0],upperarm_l:[5,0,0]},pose:'a',
  targets:{1:50,4:63},fitTargets:{1:50},digits:{L:{index:[1,2,3]},R:{index:[4,5,6]}},detail:{survey:{neckLift:0}}})

function editor(s=project()){
  const log={edits:[],toasts:[],tasks:0}
  const ctx={s,loading:false,pending:null,motion:{active:false},fixed:false,dom:{busy:{textContent:''}},
    snapshot(){return structuredClone(ctx.s)},
    async task(label,fn){
      if(ctx.loading)return
      log.tasks++;ctx.loading=true
      try{return await fn()}finally{ctx.loading=false}
    },
    edit(write,phase,options){
      assert.ok(!ctx.loading,'edit inside a task')
      log.edits.push({phase,options});write(ctx.s)
    },
    notify(...args){log.toasts.push(args)}}
  return {ctx,log}
}
const blank={data:new Uint8ClampedArray(4),width:1,height:1}
function deps(found,compute,{locked=false,appearance,pixels=blank}={}){
  const calls=[]
  return {calls,deps:{decode:async()=>({image:{src:'blob:photo'},release(){calls.push('release')}}),
    detect:async()=>found,locked:async()=>locked,bodyHeight:()=>1.8,pixels:()=>pixels,
    compute:async(ctx,pairs,isFace,scope,options)=>{
      calls.push({angle:pairs[0].angle,isFace,scope,visible:options.visibleJoints,mouthAware:options.mouthAware})
      return compute(options.base,pairs[0],ctx,scope)
    },
    appearance:async(ctx,state,pair,data,mode)=>{
      calls.push({appearance:mode,placement:pair.item()})
      return appearance?appearance(state,mode):{state,info:{skin:{changed:0}}}
    }}}
}
const real=c=>c!=='release'&&!c.appearance
const bytes=(s,k)=>JSON.stringify(s[k])

test('face-only drop: ONE edit, head changes, targets/pose/digits byte-identical, nothing persisted',async()=>{
  const {ctx,log}=editor()
  const before=structuredClone(ctx.s)
  const {deps:d,calls}=deps({pose:null,face:face()},(base,pair)=>({results:[{mode:'face',changed:3}],outcome:{
    state:{...base,head:{...base.head,jaw:9},frames:[[1,2,3]]},placements:[[pair.key,{x:.2,height:.31}]],
    changed:[{mode:'face',changed:3}],local:false}}))
  const run=await matchImage(ctx,{name:'me.jpg',type:'image/jpeg'},d)
  assert.ok(run)
  assert.equal(log.edits.length,1)
  assert.deepEqual(log.edits[0],{phase:'commit',options:{measure:false,resetFit:true,panel:true}})
  assert.equal(ctx.s.head.jaw,9)
  for(const k of ['targets','pose','digits','fitTargets','angles','look','detail','attachments'])
    assert.equal(bytes(ctx.s,k),bytes(before,k),k)
  assert.equal(ctx.s.frames,undefined)
  assert.deepEqual(calls.filter(real).map(({angle,isFace,scope,mouthAware})=>({angle,isFace,scope,mouthAware})),[{angle:'Front',isFace:true,scope:'face',mouthAware:true}])
  // Appearance projects through the face fit's registration, not a default.
  assert.deepEqual(calls.find(c=>c.appearance),{appearance:'all',placement:{name:'Dropped photo',height:.31,x:.2,y:0,rotation:0,flip:false}})
  assert.ok(calls.includes('release'))
  assert.deepEqual(log.toasts,[['Close-up · Face · 3 controls · Appearance unchanged · Hair colour skipped · no hair mask · Undo to restore',false,8000]])
})

test('merge guard: a fitter writing outside the plan aborts with that path and applies nothing',async()=>{
  const {ctx,log}=editor()
  const before=structuredClone(ctx.s)
  const {deps:d}=deps({pose:null,face:face()},base=>({results:[],outcome:{
    state:{...base,head:{...base.head,jaw:9},targets:{...base.targets,4:99}},placements:[],
    changed:[{mode:'face',changed:1},{mode:'body',changed:1}],local:false}}))
  assert.equal(await matchImage(ctx,{name:'me.png',type:'image/png'},d),undefined)
  assert.equal(log.edits.length,0)
  assert.deepEqual(ctx.s,before)
  assert.deepEqual(log.toasts,[['Photo match stopped: a fit changed targets.4 outside the visible regions. Nothing was applied.',true]])
})

test('merge guard: a hidden leg moved by the pose fit is rejected; visible joints reach the fitter',async()=>{
  const {ctx,log}=editor()
  // Knees at 0.55 pass the fitter's own 0.55 mark threshold, but the legs
  // region scores 0.483 (a low-confidence skip), so they must not move.
  const found={pose:pose({regions:{legs:.1,feet:.1},conf:{23:.9,24:.9,25:.55,26:.55}}),face:fullBodyFace()}
  const write=angles=>base=>({results:[{mode:'pose',changed:2}],outcome:{state:{...base,angles:{...base.angles,...angles}},
    placements:[],changed:[{mode:'pose',changed:2}],local:false}})
  const bad=deps(found,write({upperarm_l:[20,0,0],thigh_l:[0,0,30]}))
  await matchImage(ctx,{name:'a.webp',type:'image/webp'},bad.deps)
  assert.equal(log.edits.length,0)
  assert.match(log.toasts[0][0],/^Photo match stopped: a fit changed angles\.thigh_l /)
  assert.equal(bad.calls[0].scope,'pose')
  assert.ok(bad.calls[0].visible.has(13)&&!bad.calls[0].visible.has(25))
  const good=deps(found,write({upperarm_l:[20,0,0]}))
  await matchImage(ctx,{name:'a.webp',type:'image/webp'},good.deps)
  assert.equal(log.edits.length,1)
  assert.deepEqual(ctx.s.angles.upperarm_l,[20,0,0])
  assert.equal(ctx.s.angles.thigh_l,undefined)
  assert.deepEqual(log.toasts[1],['Front photo · Pose · 2 controls · Legs skipped (low confidence) · Face shape skipped (needs a close-up) · Undo to restore',false,8000])
})

test('chained fits share one detached state and commit as ONE edit',async()=>{
  const {ctx,log}=editor()
  const seen=[]
  // A full-length photo whose face is also large enough for a close-up.
  const {deps:d,calls}=deps({pose:pose(),face:face({height:.3,cy:.3})},(base,pair)=>{
    seen.push(structuredClone(base))
    return pair.angle==='Front'&&calls.length===1?
      {results:[{mode:'pose',changed:1},{mode:'body',changed:2}],outcome:{state:{...base,targets:{...base.targets,4:70},angles:{...base.angles,thigh_l:[0,0,4]}},
        placements:[],changed:[{mode:'pose',changed:1},{mode:'body',changed:2}],local:false}}:
      {results:[{mode:'face',changed:1}],outcome:{state:{...base,head:{...base.head,brow:5}},placements:[[pair.key,{x:0,height:.3}]],changed:[{mode:'face',changed:1}],local:false}}
  })
  await matchImage(ctx,{name:'p.jpg',type:'image/jpeg'},d)
  assert.deepEqual(calls.filter(real).map(c=>[c.isFace,c.scope]),[[false,'both'],[true,'face']])
  assert.equal(seen[1].targets[4],70,'face fit starts from the body result')
  assert.equal(log.edits.length,1)
  assert.equal(log.edits[0].options.measure,true)
  assert.deepEqual([ctx.s.targets[4],ctx.s.angles.thigh_l,ctx.s.head.brow],[70,[0,0,4],5])
})

test('aborts without applying when the project changes mid-fit',async()=>{
  const {ctx,log}=editor()
  const {deps:d}=deps({pose:null,face:face()},base=>{
    ctx.s={...ctx.s}   // an undo replaced the state during the fit
    return {results:[],outcome:{state:{...base,head:{jaw:9}},placements:[],changed:[{mode:'face',changed:1}]}}
  })
  assert.equal(await matchImage(ctx,{name:'me.jpg',type:'image/jpeg'},d),undefined)
  assert.equal(log.edits.length,0)
  assert.deepEqual(log.toasts,[])
  assert.equal(ctx.s.head.jaw,1)
})

test('rigged character: identity locked, no shape fit; skin colour only via a photo-only registration',async()=>{
  const {ctx,log}=editor()
  const before=structuredClone(ctx.s)
  const {deps:d,calls}=deps({pose:null,face:face()},(base,pair,_,scope)=>{
    assert.equal(scope,'photo','no shape fit on a rigged character')
    return {results:[],outcome:{state:base,placements:[[pair.key,{x:.1,height:.29,rotation:2}]],changed:[]}}
  },{locked:true,appearance:(state,mode)=>({state:{...state,look:{...state.look,skin:'#c08070'}},info:{skin:{changed:1}}})})
  await matchImage(ctx,{name:'me.jpg',type:'image/jpeg'},d)
  assert.deepEqual(calls.filter(real).map(c=>[c.isFace,c.scope]),[[true,'photo']])
  assert.deepEqual(calls.find(c=>c.appearance).appearance,'skin')
  assert.equal(log.edits.length,1)
  assert.equal(ctx.s.look.skin,'#c08070')
  assert.equal(bytes(ctx.s,'head'),bytes(before,'head'))
  assert.deepEqual(log.toasts,[['Close-up · Appearance · skin · Hair colour skipped · no hair mask · Identity locked · Undo to restore',false,8000]])
})

test('no person, a fitter error, and a busy editor are reported or ignored',async()=>{
  let {ctx,log}=editor()
  await matchImage(ctx,{name:'x.png',type:'image/png'},deps({pose:null,face:null,error:'Crop to one person'},()=>assert.fail()).deps)
  assert.deepEqual(log.toasts,[['Crop to one person',true]])
  ;({ctx,log}=editor())
  await matchImage(ctx,{name:'x.png',type:'image/png'},deps({pose:null,face:face()},()=>({outcome:{error:'Front · No clear face. Try a clearer crop.'}})).deps)
  assert.equal(log.edits.length,0)
  assert.deepEqual(log.toasts,[['Close-up · Face skipped · Front · No clear face. Try a clearer crop. · Appearance skipped · face not registered · Hair colour skipped · no hair mask · Nothing changed',false,8000]])
  ;({ctx,log}=editor())
  ctx.pending={}
  await matchImage(ctx,{name:'x.png',type:'image/png'},deps({pose:null,face:face()},()=>assert.fail()).deps)
  assert.equal(log.tasks,0)
})

test('state diff reports leaf, added, removed and retyped paths; the allow-list is prefix-by-segment',()=>{
  const a={head:{jaw:1,brow:[1,2]},angles:{head:[0,0,0]},pose:'a',solved:new Float32Array([1,2])}
  const b={head:{jaw:1,brow:[1,3]},angles:{head:[0,0,0],thigh_l:[0,0,1]},pose:null,solved:new Float32Array([1,2])}
  assert.deepEqual(diffPaths(a,b),['head.brow.1','angles.thigh_l','pose'])
  assert.deepEqual(diffPaths(a,structuredClone(a)),[])
  assert.equal(allowedPath('angles.head.2',['angles.head']),true)
  assert.equal(allowedPath('angles.headTilt',['angles.head']),false)
  assert.deepEqual(outsidePaths(a,b,['head','angles.thigh_l']),['pose'])
})

test('headless pair: transient key, frozen entry, image via the layer shim',()=>{
  const image={src:'blob:x'}
  const body=headlessPair(image,'Back',false,{height:1.72})
  assert.equal(body.key,'matchImageBack')
  assert.deepEqual(body.item(),{name:'Dropped photo',height:1.72,x:0,y:0,flip:false})
  assert.equal(body.layer.querySelector('img'),image)
  assert.ok(Object.isFrozen(body.item()))
  const head=headlessPair(image,'Front',true)
  assert.deepEqual(head.item(),{name:'Dropped photo',height:.3,x:0,y:0,rotation:0,flip:false})
})

test('viewport drop routing: image files on the viewport only; board and dialogs keep theirs',()=>{
  const at=(...classes)=>({closest:sel=>sel.split(',').some(s=>classes.includes(s.slice(1)))?{}:null})
  const jpg={name:'me.jpg',type:'image/jpeg'}
  assert.equal(viewportPhotoDrop(jpg,at('viewport'),false),true)
  assert.equal(viewportPhotoDrop({name:'me.PNG',type:''},at('viewport'),false),true)
  assert.equal(viewportPhotoDrop(jpg,at('viewport'),true),false)
  assert.equal(viewportPhotoDrop(jpg,at('sidebar'),false),false)
  assert.equal(viewportPhotoDrop(jpg,at('viewport','ref-grid'),false),false)
  assert.equal(viewportPhotoDrop(jpg,at('viewport','ref-controls'),false),false)
  assert.equal(viewportPhotoDrop({name:'a.humanoit',type:''},at('viewport'),false),false)
  assert.equal(viewportPhotoDrop(jpg,null,false),false)
  assert.equal(isImageFile({name:'scan.glb',type:'model/gltf-binary'}),false)
})

test('visible joints: the filter removes hidden marks and gates limb-wide moves',()=>{
  const views=[{marks:[{key:0},{key:11},{key:13},{key:25},{key:27}]},{marks:[{key:12}]}]
  assert.deepEqual([...observedKeys(views)],[0,11,13,25,27,12])
  assert.deepEqual([...observedKeys(views,new Set([0,11,12,13,14]))],[0,11,13,12])
  assert.equal(coversLimbs(undefined),true)
  assert.equal(coversLimbs(new Set([11,12,13,14,15,16,23,24,25,26,27,28])),true)
  assert.equal(coversLimbs(new Set([11,12,13,14,15,16,23,24,25,26,27])),false)
})

// Expected states were produced by running the PRE-REFACTOR inline commit
// body (0ac62cc src/app/auto-align/index.js:146-156, extracted verbatim)
// over these exact outcomes. Pinned as literals.
test('applyAlign reproduces the pre-refactor Reference-board commit',()=>{
  const base=()=>({attachments:{referenceFront:{name:'f',x:0,y:0,height:1.8,flip:false},referenceSide:{name:'s',x:.1,y:.2,height:1.7,flip:true}},
    head:{jaw:1},angles:{head:[0,0,0],upperarm_l:[5,0,0]},targets:{1:50},fitTargets:{1:50},detail:{survey:{neckLift:0}},pose:'a',look:{skin:1}})
  const result={head:{jaw:7},angles:{head:[0,0,3],upperarm_l:[9,1,0]},targets:{1:61,4:70},fitTargets:{1:61},detail:{survey:{neckLift:2}},pose:'relaxed',look:{skin:9}}
  const F={name:'f',x:0,y:0,height:1.8,flip:false},S={name:'s',x:.1,y:.2,height:1.7,flip:true}
  const keep={head:{jaw:1},angles:{head:[0,0,0],upperarm_l:[5,0,0]},targets:{1:50},fitTargets:{1:50},detail:{survey:{neckLift:0}},pose:'a',look:{skin:1}}
  const cases=[
    [{placements:[['referenceFront',{x:.01,y:.02,height:.31,rotation:1.5}]],changed:[{mode:'face',pitch:3}],state:result},
      {...keep,attachments:{referenceFront:{name:'f',x:.01,y:.02,height:.31,flip:false,rotation:1.5},referenceSide:S},head:{jaw:7},angles:{head:[0,0,3],upperarm_l:[9,1,0]}}],
    [{placements:[],changed:[{mode:'face'}],state:result},{...keep,attachments:{referenceFront:F,referenceSide:S},head:{jaw:7}}],
    [{placements:[['referenceSide',{x:.3,camera:{ortho:true,focal:68}}]],changed:[{mode:'body'}],state:result},
      {...keep,attachments:{referenceFront:F,referenceSide:{name:'s',x:.3,y:.2,height:1.7,flip:true,camera:{ortho:true,focal:68}}},targets:{1:61,4:70},fitTargets:{1:61}}],
    [{placements:[],changed:[{mode:'body'}],state:{...result,fitTargets:undefined}},{...keep,attachments:{referenceFront:F,referenceSide:S},targets:{1:61,4:70}}],
    [{placements:[],changed:[{mode:'glutes'},{mode:'profile'}],state:result},{...keep,attachments:{referenceFront:F,referenceSide:S},detail:{survey:{neckLift:2}}}],
    [{placements:[],changed:[{mode:'neck'}],state:result},{...keep,attachments:{referenceFront:F,referenceSide:S},angles:{head:[0,0,3],upperarm_l:[9,1,0]},detail:{survey:{neckLift:2}}}],
    [{placements:[],changed:[{mode:'pose'}],state:result},{...keep,attachments:{referenceFront:F,referenceSide:S},angles:{head:[0,0,3],upperarm_l:[9,1,0]},pose:'relaxed'}],
    [{placements:[],changed:[{mode:'hands'}],state:result,local:true},{...keep,attachments:{referenceFront:F,referenceSide:S},angles:{head:[0,0,3],upperarm_l:[9,1,0]},pose:'relaxed'}],
    [{placements:[['referenceFront',{y:-.4}]],changed:[],state:result},{...keep,attachments:{referenceFront:{name:'f',x:0,y:-.4,height:1.8,flip:false},referenceSide:S}}]
  ]
  for(const [i,[outcome,expected]] of cases.entries())
    assert.deepEqual(JSON.parse(JSON.stringify(applyAlign(base(),{local:false,...outcome}))),expected,'case '+i)
})

test('expression, face shape, appearance and hair colour land in ONE edit; the expression precedes the shape fit',async()=>{
  const {ctx,log}=editor({...project(),head:{jaw:1,expression:{frown:.3},rawExpression:{'CTRL_expressions.jawOpen':.4}}})
  const hairScene=scene()
  const base=face({height:.32})
  const points=base.points.map((p,i)=>hairScene.points[i]??p)
  const found={pose:null,face:{...base,points,blendshapes:{mouthSmileLeft:.5,mouthSmileRight:.6,eyeBlinkLeft:.3}},hair:hairScene.hairMask}
  const seen=[]
  const {deps:d}=deps(found,(state,pair)=>{
    seen.push(structuredClone(state.head))
    return {results:[{mode:'face',changed:2}],outcome:{state:{...state,head:{...state.head,jaw:4}},
      placements:[[pair.key,{x:0,height:.3}]],changed:[{mode:'face',changed:2}]}}
  },{pixels:hairScene.pixels,appearance:state=>({state:{...state,look:{...state.look,skin:'#c08070'}},info:{skin:{changed:1}}})})
  d.hairStyles=async()=>[]
  await matchImage(ctx,{name:'me.jpg',type:'image/jpeg'},d)
  assert.deepEqual(seen[0].expression,{blinkL:.3,smile:.55},'the shape fit sees the expression')
  assert.equal(log.edits.length,1)
  assert.deepEqual(ctx.s.head,{jaw:4,expression:{blinkL:.3,smile:.55},rawExpression:{}})
  assert.deepEqual(ctx.s.look,{skin:'#c08070',hairColor:'#34221a'})
  assert.deepEqual(log.toasts,[['Close-up · Expression · blinkL, smile · Face · 2 controls · Appearance · skin · Hairstyle skipped · no installed style · Hair colour #34221a · Lips and chin not fitted (expression) · Undo to restore',false,8000]])
})

// Hair colour from the segmenter mask, never from a band around the head.
// scene(): skin oval #e0b4a0, hair ring #34221a (hair.js hairColor tests).
async function hairDrop(paint){
  const {ctx,log}=editor()
  const hairScene=scene(),{pixels,hairMask}=hairScene,{data,width,height}=pixels,ratio=width/height
  // paint(x, y) -> [rgb, inMask] or null: repaint a pixel and set its mask bit.
  for(let v=0;v<height;v++)for(let u=0;u<width;u++){
    const p=paint(((u+.5)/width-.5)*ratio,.5-(v+.5)/height)
    if(!p)continue
    data.set(p[0],4*(v*width+u));hairMask.data[v*width+u]=p[1]?1:0
  }
  const base=face({height:.32})
  const found={pose:null,face:{...base,points:base.points.map((p,i)=>hairScene.points[i]??p)},hair:hairMask}
  const {deps:d}=deps(found,(state,pair)=>({results:[],outcome:{state,placements:[[pair.key,{x:0,height:.3}]],changed:[]}}),{pixels})
  d.hairStyles=async()=>[]
  await matchImage(ctx,{name:'me.jpg',type:'image/jpeg'},d)
  return {look:ctx.s.look,toast:log.toasts[0][0]}
}
const ring=(x,y,a,b)=>{const r=Math.hypot(x/.12,y/.16);return r>a&&r<=b&&y>-.05}

test('a bald or covered head: skin round the head is not written as hair colour',async()=>{
  // Bald: skin colour where the hair was; the segmenter finds only a wisp.
  const {look,toast}=await hairDrop((x,y)=>ring(x,y,1,1.6)?[[224,180,160],y>.245&&Math.abs(x)<.03]:null)
  assert.equal(look.hairColor,undefined)
  assert.match(toast,/ · Hair colour skipped · too little hair in view · hairstyle: too little hair in view · Nothing changed$/)
})

test('a headscarf the segmenter calls hair, the colour of the skin, is not written as hair colour',async()=>{
  // 4.27 ΔE from the skin, the whole ring under the mask.
  const {look,toast}=await hairDrop((x,y)=>ring(x,y,1,1.6)?[[210,170,150],true]:null)
  assert.equal(look.hairColor,undefined)
  assert.match(toast,/ · Hair colour skipped · hair too close to the skin colour \(covered or bald head\?\) · /)
})

test('white hair behind a bare forehead and temples is read from the hair, not the skin beside it',async()=>{
  // Skin out to 1.25x the oval (receding hairline), white hair from there to 1.6x.
  const {look,toast}=await hairDrop((x,y)=>ring(x,y,1,1.25)?[[224,180,160],false]:ring(x,y,1.25,1.6)?[[236,234,230],true]:null)
  assert.equal(look.hairColor,'#eceae6')
  assert.match(toast,/ · Hair colour #eceae6 · /)
})

test('head tilt from the photo is applied as head pose in the same single edit, keeping pitch',async()=>{
  const {ctx,log}=editor({...project(),angles:{head:[3,-2,6],upperarm_l:[5,0,0]}})
  const t=-8*Math.PI/180,base=face()
  const found={pose:null,face:{...base,matrix:[Math.cos(t),Math.sin(t),0,0,-Math.sin(t),Math.cos(t),0,0,0,0,1,0,0,0,0,1]}}
  const seen=[]
  const {deps:d}=deps(found,(state,pair)=>{seen.push(structuredClone(state.angles.head))
    return {results:[{mode:'face',changed:1}],outcome:{state:{...state,head:{...state.head,jaw:3}},placements:[[pair.key,{x:0,height:.3}]],changed:[{mode:'face',changed:1}]}}})
  await matchImage(ctx,{name:'me.jpg',type:'image/jpeg'},d)
  assert.deepEqual(seen[0],[0,8,6],'the face fit sees the tilted head')
  assert.equal(log.edits.length,1)
  assert.deepEqual(ctx.s.angles,{head:[0,8,6],upperarm_l:[5,0,0]})
  assert.match(log.toasts[0][0],/^Close-up · Head · tilt 8° · Face · 1 control/)
})

test('detected hands go to the body fit only; the plan lets the arms turn the wrists',async()=>{
  const {ctx}=editor()
  const hands=[{side:'r',score:.99,points:Array.from({length:21},()=>({x:0,y:0,z:0}))}]
  const found={pose:pose(),face:face({height:.3,cy:.3}),hands}
  const {deps:d,calls}=deps(found,(base,pair)=>({results:[],outcome:{state:base,placements:[[pair.key,{x:0,height:.3}]],changed:[]}}))
  const seen=[]
  const compute=d.compute
  d.compute=async(ctx,pairs,isFace,scope,options)=>{seen.push([isFace,scope,options.hands]);return compute(ctx,pairs,isFace,scope,options)}
  await matchImage(ctx,{name:'p.jpg',type:'image/jpeg'},d)
  assert.deepEqual(seen.map(([f,s,h])=>[f,s,h===hands]),[[false,'both',true],[true,'face',false]])
  const p=planMatch(classify(found))
  assert.ok(p.allowedPaths.includes('angles.hand_r')&&p.allowedPaths.includes('angles.hand_l'))
  // No hands detected: none passed.
  const {ctx:c2}=editor(),{deps:d2}=deps({...found,hands:[]},(base,pair)=>({results:[],outcome:{state:base,placements:[[pair.key,{x:0,height:.3}]],changed:[]}}))
  const seen2=[];const c=d2.compute;d2.compute=async(...a)=>{seen2.push(a[4].hands);return c(...a)}
  await matchImage(c2,{name:'p.jpg',type:'image/jpeg'},d2)
  assert.equal(seen2[0],undefined)
})
