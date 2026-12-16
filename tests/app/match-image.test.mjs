import {test} from 'node:test'
import assert from 'node:assert/strict'
import {matchImage} from '../../src/app/match-image/index.js'
import {diffPaths,allowedPath,outsidePaths} from '../../src/app/match-image/diff.js'
import {headlessPair} from '../../src/app/match-image/pair.js'
import {viewportPhotoDrop,isImageFile} from '../../src/app/match-image/drop.js'
import {applyAlign} from '../../src/app/auto-align/apply.js'
import {observedKeys,coversLimbs} from '../../src/app/auto-align/visible.js'
import {pose,face,fullBodyFace} from './fixtures/match-image.mjs'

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
function deps(found,compute,{locked=false}={}){
  const calls=[]
  return {calls,deps:{decode:async()=>({image:{src:'blob:photo'},release(){calls.push('release')}}),
    detect:async()=>found,locked:async()=>locked,bodyHeight:()=>1.8,
    compute:async(ctx,pairs,isFace,scope,options)=>{
      calls.push({angle:pairs[0].angle,isFace,scope,visible:options.visibleJoints})
      return compute(options.base,pairs[0],ctx)
    }}}
}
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
  assert.deepEqual(calls.filter(c=>c!=='release').map(({angle,isFace,scope})=>({angle,isFace,scope})),[{angle:'Front',isFace:true,scope:'face'}])
  assert.ok(calls.includes('release'))
  assert.deepEqual(log.toasts,[['Close-up · Face · 3 controls · Undo to restore',false,8000]])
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
      {results:[{mode:'face',changed:1}],outcome:{state:{...base,head:{...base.head,brow:5}},placements:[],changed:[{mode:'face',changed:1}],local:false}}
  })
  await matchImage(ctx,{name:'p.jpg',type:'image/jpeg'},d)
  assert.deepEqual(calls.filter(c=>c!=='release').map(c=>[c.isFace,c.scope]),[[false,'both'],[true,'face']])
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

test('rigged character: identity locked toast, no fit, no edit',async()=>{
  const {ctx,log}=editor()
  const {deps:d,calls}=deps({pose:null,face:face()},()=>assert.fail('no fit'),{locked:true})
  await matchImage(ctx,{name:'me.jpg',type:'image/jpeg'},d)
  assert.equal(log.edits.length,0)
  assert.equal(calls.filter(c=>c!=='release').length,0)
  assert.deepEqual(log.toasts,[['Close-up · Identity locked · Nothing changed',false,8000]])
})

test('no person, a fitter error, and a busy editor are reported or ignored',async()=>{
  let {ctx,log}=editor()
  await matchImage(ctx,{name:'x.png',type:'image/png'},deps({pose:null,face:null,error:'Crop to one person'},()=>assert.fail()).deps)
  assert.deepEqual(log.toasts,[['Crop to one person',true]])
  ;({ctx,log}=editor())
  await matchImage(ctx,{name:'x.png',type:'image/png'},deps({pose:null,face:face()},()=>({outcome:{error:'Front · No clear face. Try a clearer crop.'}})).deps)
  assert.equal(log.edits.length,0)
  assert.deepEqual(log.toasts,[['Close-up · Face skipped · Front · No clear face. Try a clearer crop. · Nothing changed',false,8000]])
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
