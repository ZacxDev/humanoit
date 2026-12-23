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
const {FAMILIES,familyOf,familyOfPose,pickFamily,pickBite,biteCandidates,prepareChoices,applyMouthChoice,chooseMouth,currentChoice}=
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
// as open; no closed row scored; the smile family's best is upper-.
const detected={smile:.5,jawOpen:.2}
const row=(name,expression,score,raw={})=>({name,expression,raw,score,read:{appearance:{name},geometry:{}}})
const tried=[row('baseline',detected,.40),row('closed',{smile:.5},null),row('upper',{smile:.5,upperLip:.4},.30),
  row('open',{smile:.5,jawOpen:.3,lowerLip:.3},.45),row('upper-',{smile:.5,upperLip:.25},.22),row('upper+',{smile:.5,upperLip:.55},.28),
  row('bite',{smile:.5,upperLip:.5},.01,{mouthLowerLipBiteL:1,mouthLowerLipBiteR:1})]
const fresh={closed:.33,bite:.5,'bite-':.45,'bite+':.1,biteL:.3,biteR:.2,biteLight:.31}
const touch={bite:3,'bite+':0,'bite-':5,biteL:2,biteR:0,biteLight:4}

test('family selection: chooser best per family, a family the chooser has no score for probed now, the auto pose as committed',async()=>{
  const measured=[],widths=[]
  const state={head:{expression:{smile:.5,upperLip:.25},rawExpression:{},values:{mouthWidth:16,jaw:2}},look:{}}
  const choices=await prepareChoices({state,start:4,target:{},tried,widthTarget:.8,auto:'smile'},{
    measure:async(c,s)=>{measured.push([c.name,s.head.values.mouthWidth]);return {appearance:{touching:touch[c.name]??null},geometry:{}}},
    score:(read,c)=>fresh[c.name],
    width:async(s,target)=>{widths.push([s.head.expression,s.head.rawExpression,s.head.values.mouthWidth,target]);return 10+widths.length},
    thumbnail:async s=>'thumb:'+JSON.stringify(s.head.expression)+':'+s.head.values.mouthWidth
  })
  assert.deepEqual(choices.map(c=>c.name),['closed','auto','biteL','baseline'])
  assert.deepEqual(choices.map(c=>c.auto),[false,true,false,false])
  // Every probe on the width the chooser saw (4), the closed state and the whole bite family.
  assert.deepEqual(measured,[['closed',4],['bite',4],['bite-',4],['bite+',4],['biteL',4],['biteR',4],['biteLight',4]])
  // Width fits from 4 for the three non-automatic choices; the automatic one keeps its committed 16.
  assert.deepEqual(widths,[[{smile:.5},{},4,.8],[{smile:.5,upperLip:.5},{mouthLowerLipBiteL:1,mouthLowerLipBiteR:0},4,.8],[detected,{},4,.8]])
  assert.deepEqual(choices.map(c=>c.mouthWidth),[11,16,12,13])
  assert.deepEqual(choices.map(c=>c.thumbnail),['thumb:{"smile":0.5}:11','thumb:{"smile":0.5,"upperLip":0.25}:16',
    'thumb:{"smile":0.5,"upperLip":0.5}:12','thumb:{"smile":0.5,"jawOpen":0.2}:13'])
  assert.deepEqual(choices.map(c=>c.score),[.33,null,.3,.40])
})

test('family selection: the smile is the chooser best within the family when the fit chose another',async()=>{
  const state={head:{expression:{smile:.5},rawExpression:{},values:{mouthWidth:4}},look:{}}
  const choices=await prepareChoices({state,start:4,target:{},tried,widthTarget:null,auto:'closed'},{
    measure:async()=>({appearance:{touching:0},geometry:{}}),score:(r,c)=>fresh[c.name]??.9,
    width:async()=>assert.fail('no width fit without a width target'),thumbnail:async()=>null})
  assert.deepEqual(choices.map(c=>[c.family,c.name,c.mouthWidth]),[['closed','auto',4],['smile','upper-',4],['bite','bite',4],['open','baseline',4]])
  assert.deepEqual(pickFamily(tried,'smile').name,'upper-')
  assert.equal(pickFamily(tried,'closed'),null)
})

test('bite contact: chooser bite rows that carry the contact measure are reused, other poses probed',async()=>{
  const measured=[]
  const bites=[{...tried[6],read:{appearance:{touching:6},geometry:{}}},
    // Same name, other pose (the chooser's light bite comes off its upper smile): probed again.
    row('biteLight',{smile:.5,upperLip:.4},.02,{mouthLowerLipBiteL:.5,mouthLowerLipBiteR:.5})]
  bites[1].read.appearance.touching=9
  const state={head:{expression:detected,rawExpression:{},values:{mouthWidth:4}},look:{}}
  const choices=await prepareChoices({state,start:4,target:{},tried:[...tried.slice(0,6),...bites],widthTarget:null,auto:'open'},{
    measure:async c=>{measured.push(c.name);return {appearance:{touching:touch[c.name]},geometry:{}}},score:(r,c)=>fresh[c.name],
    width:async()=>null,thumbnail:async()=>null})
  assert.deepEqual(measured,['closed','bite-','bite+','biteL','biteR','biteLight'])
  // The reused canonical bite (.01, contact 6) wins.
  assert.deepEqual([choices[2].name,choices[2].score,choices[2].touching],['bite',.01,6])
})

test('bite contact: the best score among poses with contact, else the canonical bite',()=>{
  const r=(name,score,touching)=>({name,score,read:{appearance:{touching}}})
  assert.equal(pickBite([r('bite',.5,3),r('bite+',.1,0),r('biteL',.3,2),r('biteR',.2,null)]).name,'biteL')
  assert.equal(pickBite([r('bite',.5,0),r('bite+',.1,0),r('biteR',.2,null)]).name,'bite')
  assert.deepEqual(biteCandidates({smile:.5,jawOpen:.2}).map(c=>[c.name,c.expression.upperLip,c.raw.mouthLowerLipBiteL,c.raw.mouthLowerLipBiteR]),
    [['bite',.5,1,1],['bite-',.35,1,1],['bite+',.65,1,1],['biteL',.5,1,0],['biteR',.5,0,1],['biteLight',.35,.5,.5]])
})

// The stub stage from the recheck test: the detector shows the bite scene for
// a model posed with mouthLowerLipBiteL, the upper-teeth scene otherwise; the
// renderer poses an incisor quad and a lower-lip quad that touch (lip top at
// the teeth's bottom row) only for that same channel, unless `apart`.
function withEyes(s){
  const pt=(x,y)=>({x:(x-100)/200,y:.5-y/200,confidence:1})
  Object.assign(s.points,{33:pt(55,50),133:pt(85,50),159:pt(70,46),145:pt(70,54),263:pt(145,50),362:pt(115,50),386:pt(130,46),374:pt(130,54)})
  return s
}
const UPPER=withEyes(scene([[86,100,TEETH]],{inner:[86,100]})),BITE=withEyes(scene([[86,118,TEETH]],{inner:[86,100]}))
function stage(apart=false){
  let last=null
  globalThis.stubDetect=async()=>{const s=last?.raw?.mouthLowerLipBiteL?BITE:UPPER;return {photo:s.pixels,points:s.points}}
  const figure={group:{position:new Vector3()},update(m){last=m}}
  const first=buildDentition().crowns[5].first
  const renderer={getRenderTarget:()=>null,setRenderTarget(){},clear(){},readRenderTargetPixels(){},
    render(_,view){
      function quad(top,bottom,lip){
        const g=new BufferGeometry(),p=[]
        for(const [x,y] of [[300,top],[340,top],[340,bottom],[300,bottom]])
          p.push(...new Vector3(x/320-1,1-y/384,0).unproject(view).toArray())
        g.setAttribute('position',new Float32BufferAttribute(p,3))
        g.setIndex([...Array(lip?0:first).fill(0),0,1,2,0,2,3])
        if(lip)g.setAttribute('lipBand',new Float32BufferAttribute(Array(4).fill([1,-1,1]).flat(),3))
        else g.userData.dental=true
        return new Mesh(g)
      }
      figure.mesh=quad(!apart&&last.raw?.mouthLowerLipBiteL?384:385,410,true)
      const teeth=quad(370,384,false)
      figure.group.getObjectByName=()=>teeth
    }}
  const widths=[]
  return {widths,stage:{renderer,figure,scene:{}},body:{jointNames:['head']},
    fitIdentity:(_,s)=>{widths.push(s.head.values.mouthWidth);return {raw:s.head.rawExpression,joints:[0,1.6,0]}}}
}
async function biteChoice(apart){
  // Committed at width 16; the chooser measured at 0, so the picker does too.
  const ctx=stage(apart),state={head:{expression:{smile:.4,upperLip:.2},rawExpression:{},values:{mouthWidth:16}},look:{}}
  const probe=mouthChoiceProbe(ctx,state,undefined,parse)
  ctx.widths.length=0
  // The photo shows upper teeth over a full lower lip: biteR (no left
  // pressure) reads like it and scores best, but its incisors never meet the lip.
  const target=mouthAppearance(UPPER.pixels,UPPER.points,parse)
  const at0={...state,head:{...state.head,values:{mouthWidth:0}}}
  const base={name:'baseline',expression:state.head.expression,raw:{},read:await probe.measure({name:'baseline',expression:state.head.expression,raw:{}},at0)}
  const choices=await prepareChoices({state,start:0,target,tried:[base],widthTarget:null,auto:'smile'},
    {measure:(c,s)=>probe.measure(c,s),width:async()=>null,thumbnail:async()=>null})
  probe.dispose()
  // Baseline 1, closed 1 (the detected pose lifts the lip), bite 6, open 3: all at 0.
  assert.deepEqual(ctx.widths,Array(11).fill(0))
  return choices.find(c=>c.family==='bite')
}

test('bite contact through the live probe: depth-tested contact gates the bite family; none at all keeps the canonical bite',async()=>{
  const touching=await biteChoice(false)
  assert.deepEqual(touching.probes,[{name:'bite',score:.4399,touching:40},{name:'bite-',score:.4399,touching:40},
    {name:'bite+',score:.4399,touching:40},{name:'biteL',score:.4399,touching:40},{name:'biteR',score:0,touching:0},{name:'biteLight',score:.4399,touching:40}])
  assert.deepEqual([touching.name,touching.touching,touching.score],['bite',40,.4399])
  const apart=await biteChoice(true)
  assert.deepEqual(apart.probes.map(p=>p.touching),[0,0,0,0,0,0])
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
