// The mouth picker offered after a photo match (match-image/mouth-picker.js):
// which pose stands behind each of the four options, the bite chosen by
// measured incisor-to-lip contact, and one click as one undoable edit.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {register} from 'node:module'
import {Vector3,Mesh,BufferGeometry,Float32BufferAttribute} from 'three'
import {buildDentition} from '../../src/head/dentition.js'
import {TEETH,parse,scene} from './fixtures/mouth-scene.mjs'

register('./fixtures/vite-url-loader.mjs',import.meta.url)
register('./fixtures/stub-detect-loader.mjs',import.meta.url)
const ROOT=process.env.MATCH_ROOT?'file://'+process.env.MATCH_ROOT+'/':new URL('../../',import.meta.url).href
const context=()=>new Proxy({},{get:(_,k)=>k==='createImageData'||k==='getImageData'?(w,h)=>({data:new Uint8ClampedArray(4*(w||1)*(h||1))}):()=>{}})
globalThis.document??={createElement:()=>({getContext:context,width:0,height:0})}
const {mouthChoiceProbe}=await import(ROOT+'src/app/auto-align/fit-iris.js')
const {mouthAppearance}=await import(ROOT+'src/app/match-image/mouth-state.js')
const {FAMILIES,familyOf,familyOfPose,pickFamily,rankBite,fullContact,biteCandidates,prepareChoices,applyMouthChoice,chooseMouth,currentChoice}=
  await import(ROOT+'src/app/match-image/mouth-picker.js')

test('families: the four options in order, read from chooser names or, for the detected pose, its channels',()=>{
  assert.deepEqual(FAMILIES.map(f=>f.label),['Closed','Smile','Lip bite','Open'])
  assert.deepEqual(['closed','upper','upper-','bite','biteL','biteLight','bitePose','open','open+'].map(name=>familyOf({name})),
    ['closed','smile','smile','bite','bite','bite','bite','open','open'])
  assert.deepEqual([
    [{smile:.6},{}],[{smile:.6,jawOpen:.05,upperLip:.09},{}],[{upperLip:.25},{}],[{upperLip:.4,jawOpen:.2},{}],
    [{stretch:.3},{}],[{upperLip:.5},{mouthLowerLipBiteR:.5}]].map(([e,r])=>familyOfPose(e,r)),
  ['closed','closed','smile','open','open','bite'])
  assert.equal(familyOf({name:'baseline',expression:{upperLip:.3},raw:{}}),'smile')
})

// Chooser rows for a detected pose {smile .5, jawOpen .2}: the baseline reads
// as open; no closed row scored; the smile family's best is upper-. Its
// geometry is the reference the bite probes' drift is measured against.
const detected={smile:.5,jawOpen:.2}
const row=(name,expression,score,raw={})=>({name,expression,raw,score,read:{appearance:{name},geometry:{curve:.1,eye:.3,span:1}}})
const tried=[row('baseline',detected,.40),row('closed',{smile:.5},null),row('upper',{smile:.5,upperLip:.4},.30),
  row('open',{smile:.5,jawOpen:.3,lowerLip:.3},.45),row('upper-',{smile:.5,upperLip:.25},.22),row('upper+',{smile:.5,upperLip:.55},.28),
  row('bite',{smile:.5,upperLip:.5},.01,{mouthLowerLipBiteL:1,mouthLowerLipBiteR:1})]
const fresh={closed:.33}
// Contact per bite probe ([touching, paired]) and its smile curvature (photo .1).
const contact={bite:[3,8,.1],'bite-':[5,8,.16],'bite+':[0,8,.1],biteL:[5,8,.12],biteR:[0,6,.1],biteLight:[4,8,.1]}
const contactOf=c=>{const [touching,paired,curve]=contact[c.name];return {geometry:{curve,eye:.3,span:1},contact:{touching,paired}}}

test('family selection: chooser best per family, a family the chooser has no score for probed now, the auto pose first and the bite next',async()=>{
  const calls=[],widths=[]
  const state={head:{expression:{smile:.5,upperLip:.25},rawExpression:{},values:{mouthWidth:16,jaw:2}},look:{}}
  const choices=await prepareChoices({state,start:4,target:{geometry:{curve:.1,eye:.3,span:1}},tried,widthTarget:.8,auto:'smile'},{
    contact:async(c,s)=>{calls.push(['contact',c.name,s.head.values.mouthWidth]);return contactOf(c)},
    measure:async(c,s)=>{calls.push(['parse',c.name,s.head.values.mouthWidth]);return {appearance:{},geometry:{}}},
    score:(read,c)=>fresh[c.name],
    width:async(s,target)=>{widths.push([s.head.expression,s.head.rawExpression,s.head.values.mouthWidth,target]);return 10+widths.length},
    thumbnail:async s=>{calls.push(['thumbnail']);return 'thumb:'+JSON.stringify(s.head.expression)+':'+s.head.values.mouthWidth},
    ready:c=>calls.push(['ready',c.family]),shown:c=>calls.push(['shown',c.family,c.thumbnail!=null])
  })
  assert.deepEqual(choices.map(c=>c.name),['closed','auto','biteL','baseline'])
  assert.deepEqual(choices.map(c=>c.auto),[false,true,false,false])
  // The automatic choice first, then the bite family (no parser: contact only, all six
  // as none has full contact), then closed (parsed: the chooser never scored it) and open.
  // Every probe on the width the chooser saw (4).
  // Each option is ready (clickable) before its thumbnail renders.
  assert.deepEqual(calls,[['ready','smile'],['thumbnail'],['shown','smile',true],
    ['contact','bite',4],['contact','bite-',4],['contact','bite+',4],['contact','biteL',4],['contact','biteR',4],['contact','biteLight',4],
    ['ready','bite'],['thumbnail'],['shown','bite',true],['parse','closed',4],['ready','closed'],['thumbnail'],['shown','closed',true],
    ['ready','open'],['thumbnail'],['shown','open',true]])
  // Width fits from 4 for the three non-automatic choices; the automatic one keeps its committed 16.
  assert.deepEqual(widths,[[{smile:.5,upperLip:.5},{mouthLowerLipBiteL:1,mouthLowerLipBiteR:0},4,.8],[{smile:.5},{},4,.8],[detected,{},4,.8]])
  assert.deepEqual(choices.map(c=>c.mouthWidth),[12,16,11,13])
  assert.deepEqual(choices.map(c=>c.thumbnail),['thumb:{"smile":0.5}:12','thumb:{"smile":0.5,"upperLip":0.25}:16',
    'thumb:{"smile":0.5,"upperLip":0.5}:11','thumb:{"smile":0.5,"jawOpen":0.2}:13'])
  assert.deepEqual(choices.map(c=>c.score),[.33,null,null,.40])
  // bite- and biteL both touch in 5 columns; biteL drifts less from the photo's smile (.02 vs .06).
  assert.deepEqual(choices[2].probes,[{name:'bite',touching:3,paired:8,drift:0},{name:'bite-',touching:5,paired:8,drift:.06},
    {name:'bite+',touching:0,paired:8,drift:0},{name:'biteL',touching:5,paired:8,drift:.02},{name:'biteR',touching:0,paired:6,drift:0},
    {name:'biteLight',touching:4,paired:8,drift:0}])
})

test('family selection: the smile is the chooser best within the family when the fit chose another',async()=>{
  const state={head:{expression:{smile:.5},rawExpression:{},values:{mouthWidth:4}},look:{}}
  const choices=await prepareChoices({state,start:4,target:{},tried,widthTarget:null,auto:'closed'},{
    contact:async()=>({geometry:{curve:.1,eye:.3,span:1},contact:{touching:0,paired:4}}),
    measure:async()=>assert.fail('no parser'),
    width:async()=>assert.fail('no width fit without a width target'),thumbnail:async()=>null})
  assert.deepEqual(choices.map(c=>[c.family,c.name,c.mouthWidth]),[['closed','auto',4],['smile','upper-',4],['bite','bite',4],['open','baseline',4]])
  assert.deepEqual(pickFamily(tried,'smile').name,'upper-')
  assert.equal(pickFamily(tried,'closed'),null)
})

test('bite: probing stops at the first pose in full contact; families already prepared are skipped',async()=>{
  const probed=[]
  const state={head:{expression:detected,rawExpression:{},values:{mouthWidth:4}},look:{}}
  const choices=await prepareChoices({state,start:4,target:{},tried,widthTarget:null,auto:'open',skip:new Set(['open','smile'])},{
    contact:async c=>{probed.push(c.name);return {geometry:{curve:.1,eye:.3,span:1},contact:c.name==='bite-'?{touching:7,paired:7}:{touching:3,paired:8}}},
    measure:async()=>({appearance:{},geometry:{}}),score:()=>.33,width:async()=>null,thumbnail:async()=>null})
  assert.deepEqual(probed,['bite','bite-'])
  assert.deepEqual(choices.map(c=>c?.name??null),['closed',null,'bite-',null])
})

test('bite ranking: most touching columns, then least geometry drift, then probe order; no contact keeps the canonical bite',()=>{
  const r=(name,touching,drift)=>({name,touching,drift})
  assert.equal(rankBite([r('bite',3,0),r('bite-',5,.06),r('bite+',0,0),r('biteL',5,.02)]).name,'biteL')
  assert.equal(rankBite([r('bite',5,.02),r('bite-',5,.02),r('bite+',9,.5)]).name,'bite+')
  assert.equal(rankBite([r('bite',5,.02),r('bite-',5,.02)]).name,'bite')
  assert.equal(rankBite([r('bite',5,null),r('bite-',5,.3)]).name,'bite-')
  assert.equal(rankBite([r('bite',0,0),r('bite+',0,0),r('biteR',null,0)]).name,'bite')
  // Without contact, drift does not choose: still the canonical bite.
  assert.equal(rankBite([r('bite',0,.3),r('bite+',0,0)]).name,'bite')
  assert.deepEqual([fullContact({touching:7,paired:7}),fullContact({touching:6,paired:7}),fullContact({touching:0,paired:0}),fullContact(null)],
    [true,false,false,false])
  assert.deepEqual(biteCandidates({smile:.5,jawOpen:.2}).map(c=>[c.name,c.expression.upperLip,c.raw.mouthLowerLipBiteL,c.raw.mouthLowerLipBiteR]),
    [['bite',.5,1,1],['bite-',.35,1,1],['bite+',.65,1,1],['biteL',.5,1,0],['biteR',.5,0,1],['biteLight',.35,.5,.5]])
})

// The stub stage from the recheck test: the detector shows the bite scene for
// a model posed with mouthLowerLipBiteL, the upper-teeth scene otherwise. The
// renderer poses an incisor quad (40 columns) over a lower-lip quad; the lip
// touches the incisors' bottom row in the first TOUCH(pose) columns and sits
// one row lower in the rest (all of them apart, when `apart`).
function withEyes(s){
  const pt=(x,y)=>({x:(x-100)/200,y:.5-y/200,confidence:1})
  Object.assign(s.points,{33:pt(55,50),133:pt(85,50),159:pt(70,46),145:pt(70,54),263:pt(145,50),362:pt(115,50),386:pt(130,46),374:pt(130,54)})
  return s
}
const UPPER=withEyes(scene([[86,100,TEETH]],{inner:[86,100]})),BITE=withEyes(scene([[86,118,TEETH]],{inner:[86,100]}))
const TOUCH=({expr={},raw={}})=>!raw.mouthLowerLipBiteL?0:raw.mouthLowerLipBiteR!==1?10:{.5:20,.35:36,.65:40}[expr.upperLip]
function stage(apart=false){
  let last=null
  globalThis.stubDetect=async()=>{const s=last?.raw?.mouthLowerLipBiteL?BITE:UPPER;return {photo:s.pixels,points:s.points}}
  const figure={group:{position:new Vector3()},update(m){last=m}}
  const first=buildDentition().crowns[5].first
  const renderer={getRenderTarget:()=>null,setRenderTarget(){},clear(){},readRenderTargetPixels(){},
    render(_,view){
      const at=(x,y)=>new Vector3(x/320-1,1-y/384,0).unproject(view).toArray()
      function quads(boxes,lip){
        const g=new BufferGeometry(),p=[],index=lip?[]:Array(first).fill(0)
        for(const [x0,x1,top,bottom] of boxes){
          const k=p.length/3
          for(const [x,y] of [[x0,top],[x1,top],[x1,bottom],[x0,bottom]])p.push(...at(x,y))
          index.push(k,k+1,k+2,k,k+2,k+3)
        }
        g.setAttribute('position',new Float32BufferAttribute(p,3))
        g.setIndex(index)
        if(lip)g.setAttribute('lipBand',new Float32BufferAttribute(Array(p.length/3).fill([1,-1,1]).flat(),3))
        else g.userData.dental=true
        return new Mesh(g)
      }
      const k=apart?0:TOUCH(last)
      figure.mesh=quads([...k?[[300,300+k,384,410]]:[],...k<40?[[300+k,340,385,410]]:[]],true)
      const teeth=quads([[300,340,370,384]],false)
      figure.group.getObjectByName=()=>teeth
    }}
  const widths=[]
  return {widths,stage:{renderer,figure,scene:{}},body:{jointNames:['head']},
    fitIdentity:(_,s)=>{widths.push(s.head.values.mouthWidth);return {raw:s.head.rawExpression,expr:s.head.expression,joints:[0,1.6,0]}}}
}
async function biteChoice(apart){
  // Committed at width 16; the chooser measured at 0, so the picker does too.
  const ctx=stage(apart),state={head:{expression:{smile:.4,upperLip:.2},rawExpression:{},values:{mouthWidth:16}},look:{}}
  const probe=mouthChoiceProbe(ctx,state,undefined,parse)
  ctx.widths.length=0
  const target=mouthAppearance(UPPER.pixels,UPPER.points,parse)
  const at0={...state,head:{...state.head,values:{mouthWidth:0}}}
  const base={name:'baseline',expression:state.head.expression,raw:{},read:await probe.measure({name:'baseline',expression:state.head.expression,raw:{}},at0)}
  // Only the bite is prepared here; the other three are skipped.
  const choices=await prepareChoices({state,start:0,target,tried:[base],widthTarget:null,auto:'smile',skip:new Set(['smile','closed','open'])},
    {contact:(c,s)=>probe.contact(c,s),measure:()=>assert.fail('the bite needs no parser'),width:async()=>null,thumbnail:async()=>null})
  probe.dispose()
  const n=choices[2].probes.length
  // The baseline read and every bite probe at 0.
  assert.deepEqual(ctx.widths,Array(1+n).fill(0))
  return choices[2]
}

test('bite contact through the live probe: the depth-tested columns rank the poses, full contact stops the search, none keeps the canonical bite',async()=>{
  const bite=await biteChoice(false)
  assert.deepEqual(bite.probes.map(({name,touching,paired})=>({name,touching,paired})),
    [{name:'bite',touching:20,paired:40},{name:'bite-',touching:36,paired:40},{name:'bite+',touching:40,paired:40}])
  assert.deepEqual([bite.name,bite.touching,bite.raw,bite.expression],['bite+',40,{mouthLowerLipBiteL:1,mouthLowerLipBiteR:1},{smile:.4,upperLip:.65}])
  const apart=await biteChoice(true)
  assert.deepEqual(apart.probes.map(p=>[p.name,p.touching,p.paired]),
    [['bite',0,40],['bite-',0,40],['bite+',0,40],['biteL',0,40],['biteR',0,40],['biteLight',0,40]])
  assert.deepEqual([apart.name,apart.raw,apart.expression],['bite',{mouthLowerLipBiteL:1,mouthLowerLipBiteR:1},{smile:.4,upperLip:.5}])
})

// An editor with the real undo contract (editor.js edit/remember/travel):
// a commit edit snapshots the state before it; Undo restores that snapshot.
function editor(s){
  const ctx={s,loading:false,pending:null,undo:[],redo:[],edits:[],
    edit(write,phase,options){
      ctx.edits.push({phase,options})
      const before=structuredClone(ctx.s)
      write(ctx.s)
      if(phase==='commit')ctx.undo.push({s:before});ctx.redo.length=0
    },
    travel(dir){
      const from=dir<0?ctx.undo:ctx.redo,to=dir<0?ctx.redo:ctx.undo
      to.push({s:structuredClone(ctx.s)});ctx.s=structuredClone(from.pop().s)
    }}
  return ctx
}

test('apply and undo: one click is one commit edit recorded in the project; Undo brings the matched mouth back',()=>{
  const ctx=editor({name:'T',head:{expression:{smile:.5,upperLip:.25},rawExpression:{},values:{mouthWidth:16,jaw:2}},look:{skin:1}})
  const before=structuredClone(ctx.s)
  const choices=[
    {family:'smile',expression:{smile:.5,upperLip:.25},raw:{},mouthWidth:16},
    {family:'bite',expression:{smile:.5,upperLip:.5},raw:{mouthLowerLipBiteL:1,mouthLowerLipBiteR:0},mouthWidth:12}]
  assert.equal(currentChoice(ctx.s,choices),'smile')
  assert.equal(chooseMouth(ctx,choices[1]),true)
  assert.deepEqual(ctx.edits,[{phase:'commit',options:{panel:true}}])
  assert.deepEqual(ctx.s,{name:'T',head:{expression:{smile:.5,upperLip:.5},rawExpression:{mouthLowerLipBiteL:1,mouthLowerLipBiteR:0},
    values:{mouthWidth:12,jaw:2},mouthChoice:'bite'},look:{skin:1}})
  assert.equal(currentChoice(ctx.s,choices),'bite')
  assert.equal(ctx.undo.length,1)
  ctx.travel(-1)
  assert.deepEqual(ctx.s,before)
  assert.equal(currentChoice(ctx.s,choices),'smile')
  ctx.travel(1)
  assert.equal(currentChoice(ctx.s,choices),'bite')
  // Busy: nothing is written.
  ctx.loading=true
  assert.equal(chooseMouth(ctx,choices[0]),false)
  assert.equal(ctx.edits.length,1)
})

test('apply: a choice without a fitted width leaves the width as it is',()=>{
  const s={head:{expression:{},rawExpression:{},values:{mouthWidth:7}}}
  applyMouthChoice(s,{family:'open',expression:{jawOpen:.3},raw:{}})
  assert.deepEqual(s.head,{expression:{jawOpen:.3},rawExpression:{},values:{mouthWidth:7},mouthChoice:'open'})
})

// Invariant guard (the bug class never shipped): the recorded choice is not
// part of a rigged character's identity, so a rig never blocks the picker
// for it. The width the choice writes still is, as any width edit.
test('apply: the recorded choice is outside the rig identity key',async()=>{
  const {identityKey}=await import(ROOT+'src/rig/schema.js')
  const {project}=await import(ROOT+'src/app/models.js')
  const s=project('neutral','epic')
  const before=identityKey(s)
  applyMouthChoice(s,{family:'bite',expression:{upperLip:.5},raw:{mouthLowerLipBiteL:1,mouthLowerLipBiteR:1}})
  assert.equal(s.head.mouthChoice,'bite')
  assert.equal(identityKey(s),before)
})
