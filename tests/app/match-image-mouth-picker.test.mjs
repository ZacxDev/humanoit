// The mouth picker offered after a photo match (match-image/mouth-picker.js,
// mouth-poses.js): the pose behind each option, the lip bite ranked by 3D
// incisor-to-lip contact, and one click as one undoable edit.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {register} from 'node:module'
import {Vector3,Mesh,BufferGeometry,Float32BufferAttribute,OrthographicCamera} from 'three'
import {buildDentition} from '../../src/head/dentition.js'

register('./fixtures/vite-url-loader.mjs',import.meta.url)
register('./fixtures/stub-detect-loader.mjs',import.meta.url)
const ROOT=process.env.MATCH_ROOT?'file://'+process.env.MATCH_ROOT+'/':new URL('../../',import.meta.url).href
const context=()=>new Proxy({},{get:(_,k)=>k==='createImageData'||k==='getImageData'?(w,h)=>({data:new Uint8ClampedArray(4*(w||1)*(h||1))}):()=>{}})
globalThis.document??={createElement:()=>({getContext:context,width:0,height:0,toDataURL:()=>'data:image/jpeg'})}
const {mouthChoiceProbe,fitMouthWidth,frontProbe}=await import(ROOT+'src/app/auto-align/fit-iris.js')
const {contactColumns}=await import(ROOT+'src/app/auto-align/mouth-masks.js')
const {mouthPoses,biteCandidates,mouthGeometry,geometryDrift}=await import(ROOT+'src/app/match-image/mouth-poses.js')
const {FAMILIES,MOUTH_CHANNELS,rankBite,fullContact,prepareChoices,applyMouthChoice,chooseMouth,currentChoice}=await import(ROOT+'src/app/match-image/mouth-picker.js')

test('poses: one canonical pose per family from the detected expression, changing only the lip-parting channels',()=>{
  assert.deepEqual(FAMILIES.map(f=>f.label),['Matched','Closed','Upper teeth','Lip bite','Open','Left bite','Right bite'])
  const detected={smile:.6,jawOpen:.12,upperLip:.3,blinkL:.2}
  assert.deepEqual(mouthPoses(detected),{
    closed:{name:'closed',expression:{smile:.6,blinkL:.2},raw:{}},
    smile:{name:'upper',expression:{smile:.6,blinkL:.2,upperLip:.4},raw:{}},
    open:{name:'open',expression:{smile:.6,jawOpen:.3,upperLip:.3,blinkL:.2,lowerLip:.3},raw:{}}})
  // The round-12 lip bite: the rig's lower-lip bite channels, no roll-in, no jawBack.
  assert.deepEqual(biteCandidates(detected).map(c=>[c.name,c.expression,c.raw]),[
    ['bite',{smile:.6,blinkL:.2,upperLip:.5},{mouthLowerLipBiteL:1,mouthLowerLipBiteR:1}],
    ['bite-',{smile:.6,blinkL:.2,upperLip:.35},{mouthLowerLipBiteL:1,mouthLowerLipBiteR:1}],
    ['bite+',{smile:.6,blinkL:.2,upperLip:.65},{mouthLowerLipBiteL:1,mouthLowerLipBiteR:1}],
    ['biteL',{smile:.6,blinkL:.2,upperLip:.5},{mouthLowerLipBiteL:1,mouthLowerLipBiteR:0}],
    ['biteR',{smile:.6,blinkL:.2,upperLip:.5},{mouthLowerLipBiteL:0,mouthLowerLipBiteR:1}],
    ['biteLight',{smile:.6,blinkL:.2,upperLip:.35},{mouthLowerLipBiteL:.5,mouthLowerLipBiteR:.5}]])
})

test('drift: only a worse curvature or eye opening than the reference render counts, eye error over the photo\'s',()=>{
  const photo={curve:.1,eye:.25,span:1},base={curve:.12,eye:.25,span:1}
  assert.equal(geometryDrift(photo,{curve:.12,eye:.25,span:2},base),0)
  assert.equal(+geometryDrift(photo,{curve:.17,eye:.2,span:1},base).toFixed(4),.25)
  assert.equal(geometryDrift(photo,{curve:.1,eye:.25,span:1},base),0)
  assert.equal(geometryDrift(photo,null,base),null)
})

// Contact per bite probe ([touching, paired, curve]); the matched mouth renders curve .1 like the photo.
const contact={matched:[0,0,.1],bite:[3,8,.1],'bite-':[5,8,.16],'bite+':[0,8,.1],biteL:[5,8,.12],biteR:[0,6,.1],biteLight:[4,8,.1]}
const contactOf=c=>{const [touching,paired,curve]=contact[c.name];return {geometry:{curve,eye:.3,span:1},contact:{touching,paired}}}
const detected={smile:.5,jawOpen:.2}

test('options: Matched as committed first, then the lip bite by contact (no photo comparison), then one canonical pose per family; each ready before its thumbnail',async()=>{
  const calls=[],widths=[]
  const state={head:{expression:detected,rawExpression:{},values:{mouthWidth:16,jaw:2}},look:{}}
  const choices=await prepareChoices({state,start:4,photo:{curve:.1,eye:.3,span:1},widthTarget:.8},{
    side:()=>null,contact:async(c,s)=>{calls.push(['contact',c.name,s.head.values.mouthWidth]);return contactOf(c)},
    width:async(s,target)=>{widths.push([s.head.expression,s.head.rawExpression,s.head.values.mouthWidth,target]);return 10+widths.length},
    thumbnail:async s=>{calls.push(['thumbnail']);return 'thumb:'+JSON.stringify(s.head.expression)+':'+s.head.values.mouthWidth},
    ready:c=>calls.push(['ready',c.family]),shown:c=>calls.push(['shown',c.family,c.thumbnail!=null])
  })
  // The bite is biteL: bite- and biteL both touch in 5 columns, and biteL drifts less from the photo's smile (.02 vs .06).
  assert.deepEqual(choices.slice(0,5).map(({family,expression,raw})=>[family,expression,raw]),[
    ['matched',detected,{}],['closed',{smile:.5},{}],['smile',{smile:.5,upperLip:.4},{}],
    ['bite',{smile:.5,upperLip:.5},{mouthLowerLipBiteL:1,mouthLowerLipBiteR:0}],['open',{smile:.5,jawOpen:.3,lowerLip:.3},{}]])
  assert.deepEqual(Object.keys(choices[3]).sort(),['expression','family','mouthWidth','raw','thumbnail'])
  // Every probe on the width the match's width fit started from (4).
  assert.deepEqual(calls,[['ready','matched'],['thumbnail'],['shown','matched',true],
    ['contact','matched',4],['contact','bite',4],['contact','bite-',4],['contact','bite+',4],['contact','biteL',4],['contact','biteR',4],['contact','biteLight',4],
    ['ready','bite'],['thumbnail'],['shown','bite',true],['ready','closed'],['thumbnail'],['shown','closed',true],
    ['ready','smile'],['thumbnail'],['shown','smile',true],['ready','open'],['thumbnail'],['shown','open',true]])
  // Width fits from 4 for the four new poses; Matched keeps its committed 16.
  assert.deepEqual(widths,[[{smile:.5,upperLip:.5},{mouthLowerLipBiteL:1,mouthLowerLipBiteR:0},4,.8],[{smile:.5},{},4,.8],
    [{smile:.5,upperLip:.4},{},4,.8],[{smile:.5,jawOpen:.3,lowerLip:.3},{},4,.8]])
  assert.deepEqual(choices.slice(0,5).map(c=>c.mouthWidth),[16,12,13,11,14])
  assert.deepEqual(choices.slice(0,5).map(c=>c.thumbnail),['thumb:{"smile":0.5,"jawOpen":0.2}:16','thumb:{"smile":0.5}:12',
    'thumb:{"smile":0.5,"upperLip":0.4}:13','thumb:{"smile":0.5,"upperLip":0.5}:11','thumb:{"smile":0.5,"jawOpen":0.3,"lowerLip":0.3}:14'])
})

test('options: no width fit without a width target; bite probing stops at full contact; prepared families are skipped',async()=>{
  const probed=[]
  const state={head:{expression:detected,rawExpression:{},values:{mouthWidth:4}},look:{}}
  // Matched and Upper teeth came from an earlier, stopped preparation, thumbnails and all.
  const prepared=[{family:'matched',expression:detected,raw:{},mouthWidth:4,thumbnail:'m'},{family:'smile',expression:{smile:.5,upperLip:.4},raw:{},mouthWidth:4,thumbnail:'s'}]
  const choices=await prepareChoices({state,start:4,photo:null,widthTarget:null,prepared},{
    side:()=>null,contact:async c=>{probed.push(c.name);return {geometry:{curve:.1,eye:.3,span:1},contact:c.name==='bite-'?{touching:7,paired:7}:{touching:3,paired:8}}},
    width:async()=>assert.fail('no width fit without a width target'),thumbnail:async()=>null})
  assert.deepEqual(probed,['matched','bite','bite-'])
  assert.equal(choices[0],prepared[0])
  assert.equal(choices[2],prepared[1])
  assert.deepEqual(choices.slice(0,5).map((c,i)=>i===0||i===2?null:[c.expression,c.raw,c.mouthWidth]),[null,[{smile:.5},{},4],null,
    [{smile:.5,upperLip:.35},{mouthLowerLipBiteL:1,mouthLowerLipBiteR:1},4],[{smile:.5,jawOpen:.3,lowerLip:.3},{},4]])
})

test('options: a choice prepared before a stop but without its thumbnail gets only the thumbnail',async()=>{
  const calls=[]
  const state={head:{expression:detected,rawExpression:{},values:{mouthWidth:4}},look:{}}
  const bite={family:'bite',expression:{smile:.5,upperLip:.5},raw:{mouthLowerLipBiteL:1,mouthLowerLipBiteR:1},mouthWidth:11}
  const prepared=['matched','closed','smile','open'].map(family=>({family,expression:{},raw:{},mouthWidth:4,thumbnail:'t'})).concat(bite)
  const choices=await prepareChoices({state,start:4,photo:null,widthTarget:.8,prepared},{
    side:()=>null,contact:async()=>assert.fail('not probed again'),width:async()=>assert.fail('no width fit again'),
    thumbnail:async s=>{calls.push(['thumbnail',s.head.expression,s.head.rawExpression,s.head.values.mouthWidth]);return 'b'},
    ready:()=>assert.fail('already ready'),shown:c=>calls.push(['shown',c.family])})
  assert.deepEqual(calls,[['thumbnail',{smile:.5,upperLip:.5},{mouthLowerLipBiteL:1,mouthLowerLipBiteR:1},11],['shown','bite']])
  assert.equal(choices[3],bite)
  assert.equal(bite.thumbnail,'b')
})

test('bite ranking: most touching columns, then least drift, then probe order; no contact keeps the canonical bite',()=>{
  const r=(name,touching,drift)=>({name,touching,drift})
  assert.equal(rankBite([r('bite',3,0),r('bite-',5,.06),r('bite+',0,0),r('biteL',5,.02)]).name,'biteL')
  assert.equal(rankBite([r('bite',5,.02),r('bite-',5,.02),r('bite+',9,.5)]).name,'bite+')
  assert.equal(rankBite([r('bite',5,.02),r('bite-',5,.02)]).name,'bite')
  assert.equal(rankBite([r('bite',5,null),r('bite-',5,.3)]).name,'bite-')
  assert.equal(rankBite([r('bite',0,0),r('bite+',0,0),r('biteR',null,0)]).name,'bite')
  assert.equal(rankBite([r('bite',0,.3),r('bite+',0,0)]).name,'bite')
  assert.deepEqual([fullContact({touching:7,paired:7}),fullContact({touching:6,paired:7}),fullContact({touching:0,paired:0}),fullContact(null)],
    [true,false,false,false])
})

// A stub stage: the detector (stub-detect-loader.mjs) returns a face whose
// lip midpoint rises with upperLip (so curvature moves with the pose); the
// renderer poses an incisor quad (40 columns) over a lower-lip quad that
// touches the incisors' bottom row in the first TOUCH(pose) columns and sits
// one row lower in the rest (all of them, when `apart`).
const pt=(x,y)=>({x,y,confidence:1})
function face(upperLip=0){
  const p=[]
  Object.assign(p,{61:pt(-.25,0),291:pt(.25,0),13:pt(0,.02+upperLip*.1),14:pt(0,-.02),
    33:pt(-.225,.25),133:pt(-.075,.25),159:pt(-.15,.27),145:pt(-.15,.23),263:pt(.225,.25),362:pt(.075,.25),386:pt(.15,.27),374:pt(.15,.23)})
  return p
}
const TOUCH=({expr={},raw={}})=>!raw.mouthLowerLipBiteL?0:raw.mouthLowerLipBiteR!==1?10:{.5:20,.35:36,.65:40}[expr.upperLip]
// The pose backend reuses its output buffers: every fitIdentity writes the
// same `positions` array and `skin` arrays (here: 1 + upperLip, 0 for the
// project's own model, LIVE) and sets ctx.activeFile. The stage exposes the
// model and look it last drew (stage.model SHOWN, stage.pipeline.look LOOK),
// as stage.js does. Posed as SHOWN the figure has no mouth surfaces, so
// contact measured on it reads null.
function stage(apart=false){
  let last=null,view=null
  const updates=[],shared=new Float32Array(1),skin={a:new Float32Array(2),b:new Float32Array(1)}
  const LIVE={positions:shared,skin,raw:{},expr:{},joints:[0,1.6,0],live:true}
  const SHOWN={raw:{},expr:{},live:true},LOOK={shade:'studio',quality:'viewport'}
  let lastLook=null
  globalThis.stubDetect=async()=>({points:face(last?.expr?.upperLip??0)})
  const first=buildDentition().crowns[5].first
  function quads(boxes,lip){
    const at=(x,y)=>new Vector3(x/320-1,1-y/384,0).unproject(view).toArray()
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
  // The surfaces follow the last figure.update (built on demand, in the probe camera).
  const surfaces=()=>{
    if(!last||last.live)return {mesh:null,teeth:null}
    const k=apart?0:TOUCH(last)
    return {mesh:quads([...k?[[300,300+k,384,410]]:[],...k<40?[[300+k,340,385,410]]:[]],true),teeth:quads([[300,340,370,384]],false)}
  }
  const figure={group:{position:new Vector3(),getObjectByName:()=>surfaces().teeth},get mesh(){return surfaces().mesh},
    update(m,look){last=m;lastLook=look;updates.push(m)},get last(){return last}}
  const shadows=[]
  const renderer={getRenderTarget:()=>null,setRenderTarget(){},clear(){},readRenderTargetPixels(){},shadowMap:{needsUpdate:false},
    render(_,v){view=v;shadows.push(renderer.shadowMap.needsUpdate);renderer.shadowMap.needsUpdate=false}}
  const widths=[]
  const ctx={widths,shadows,updates,LIVE,SHOWN,shared,model:LIVE,activeFile:'live',
    stage:{renderer,figure,scene:{},model:SHOWN,pipeline:{look:LOOK}},body:{jointNames:['head']},
    fitIdentity:(_,s)=>{
      widths.push(s.head.values.mouthWidth);ctx.activeFile='probe'
      const v=1+(s.head.expression.upperLip??0)
      shared[0]=v;skin.a.fill(v);skin.b.fill(v)
      return {positions:shared,skin,raw:s.head.rawExpression,expr:s.head.expression,joints:[0,1.6,0]}
    }}
  // The project's own state: the figure as the stage last drew it, and the live model's arrays and active file.
  ctx.isLive=()=>figure.last===SHOWN&&lastLook===LOOK&&shared[0]===0&&[...skin.a,...skin.b].every(v=>v===0)&&ctx.activeFile==='live'
  return ctx
}
async function biteChoice(apart){
  // Committed at width 16; the width fit started from 0, so the probes do too.
  const ctx=stage(apart),state={head:{expression:{smile:.4,upperLip:.2},rawExpression:{},values:{mouthWidth:16}},look:{}}
  const probe=mouthChoiceProbe(ctx,state,undefined)
  ctx.widths.length=0
  const probes=[],after=[]
  const choices=await prepareChoices({state,start:0,photo:mouthGeometry(face(.2)),widthTarget:null,prepared:['matched','closed','smile','open'].map(family=>({family,expression:{},raw:{},thumbnail:null}))},
    {side:()=>null,contact:async(c,s)=>{const r=await probe.contact(c,s);probes.push([c.name,r.contact.touching,r.contact.paired]);after.push(ctx.isLive());return r},
      width:async()=>null,thumbnail:async()=>null})
  const shadowMap=ctx.stage.renderer.shadowMap.needsUpdate
  probe.dispose()
  // The matched mouth's own read (the drift reference) comes first.
  assert.deepEqual(probes[0],['matched',0,40])
  const n=probes.length-1
  // Two fits per probe (the read, then posing for the masks), all at width 0.
  assert.deepEqual(ctx.widths,Array(2*(1+n)).fill(0))
  // After every probe the figure is the project's again.
  assert.deepEqual(after,Array(1+n).fill(true))
  // Every read renders twice (its first frame would show the restored figure), each with a fresh shadow map, left stale for the viewport.
  assert.deepEqual(ctx.shadows,Array(2*(1+n)).fill(true))
  assert.equal(shadowMap,true)
  return {...choices[3],probes:probes.slice(1)}
}

test('bite contact through the live probe: depth-tested columns rank the poses, full contact stops the search, none keeps the canonical bite',async()=>{
  const bite=await biteChoice(false)
  assert.deepEqual(bite.probes,[['bite',20,40],['bite-',36,40],['bite+',40,40]])
  assert.deepEqual([bite.raw,bite.expression],[{mouthLowerLipBiteL:1,mouthLowerLipBiteR:1},{smile:.4,upperLip:.65}])
  const apart=await biteChoice(true)
  assert.deepEqual(apart.probes,[['bite',0,40],['bite-',0,40],['bite+',0,40],['biteL',0,40],['biteR',0,40],['biteLight',0,40]])
  assert.deepEqual([apart.raw,apart.expression],[{mouthLowerLipBiteL:1,mouthLowerLipBiteR:1},{smile:.4,upperLip:.5}])
})

test('probe reads never leave a probe pose: after every fit and read the live model, active file and figure are the project\'s',async()=>{
  const ctx=stage(),state={head:{expression:{smile:.4,upperLip:.2},rawExpression:{},values:{mouthWidth:0}},look:{}}
  const seen=[]
  const probe=mouthChoiceProbe(ctx,state,undefined)
  seen.push(ctx.isLive())
  const r=await probe.contact({name:'bite+',expression:{upperLip:.65},raw:{mouthLowerLipBiteL:1,mouthLowerLipBiteR:1}})
  seen.push(ctx.isLive())
  await probe.thumbnail({...state,head:{...state.head,rawExpression:{mouthLowerLipBiteL:1}}})
  seen.push(ctx.isLive())
  probe.dispose()
  // The contact was measured on the posed surfaces all the same.
  assert.deepEqual(r.contact,{paired:40,touching:40})
  assert.deepEqual(seen,[true,true,true])
})

test('width refreshes each draw while bare frontProbe defaults remain unchanged',async()=>{
  const ctx=stage(),state={head:{expression:{},rawExpression:{},values:{mouthWidth:0}},look:{}}
  let reads=0
  globalThis.stubDetect=async()=>{reads++;return {points:face(0)}}
  await fitMouthWidth(ctx,state,.6,undefined,async()=>{})
  assert.equal(reads,3)
  assert.deepEqual(ctx.shadows,[true,true,true,true])
  assert.equal(ctx.stage.renderer.shadowMap.needsUpdate,true)
  // Not isolated: the figure is left as the last read posed it (the match commits and redraws after).
  assert.equal(ctx.updates.includes(ctx.SHOWN),false)
  assert.equal(ctx.activeFile,'probe')
  // frontProbe itself (the iris fit calls it with no options).
  const bare=stage(),probe=frontProbe(bare,state,undefined)
  await probe.read({raw:{},expr:{}});await probe.read({raw:{},expr:{}})
  probe.dispose()
  assert.deepEqual(bare.shadows,[false,false,false])
  assert.equal(bare.stage.renderer.shadowMap.needsUpdate,false)
  assert.equal(bare.updates.includes(bare.SHOWN),false)
})

test('apply: a choice owns only the mouth channels, set over the expression and raw values the project has when clicked',()=>{
  assert.deepEqual(MOUTH_CHANNELS,{expression:['jawOpen','upperLip','lowerLip','stretch'],raw:['mouthLowerLipBiteL','mouthLowerLipBiteR']})
  // After the match: brows and gaze edited, a raw eye channel set.
  const s={head:{expression:{smile:.5,upperLip:.25,jawOpen:.1,browInner:.4,lookX:.2},rawExpression:{eyeLookInL:.3},values:{mouthWidth:6,jaw:2}}}
  // The choice carries the match-time smile (.9): only its mouth channels are used.
  const bite={family:'bite',expression:{smile:.9,upperLip:.5},raw:{mouthLowerLipBiteL:1,mouthLowerLipBiteR:0},mouthWidth:12}
  applyMouthChoice(s,bite)
  assert.deepEqual(s.head,{expression:{smile:.5,browInner:.4,lookX:.2,upperLip:.5},rawExpression:{eyeLookInL:.3,mouthLowerLipBiteL:1,mouthLowerLipBiteR:0},
    values:{mouthWidth:12,jaw:2}})
  assert.equal(currentChoice(s,[bite]),'bite')
  // A later brow edit keeps the choice current; a mouth edit does not.
  s.head.expression.browInner=.7
  assert.equal(currentChoice(s,[bite]),'bite')
  applyMouthChoice(s,{family:'open',expression:{smile:.9,jawOpen:.3,lowerLip:.3},raw:{},mouthWidth:8})
  assert.deepEqual(s.head.expression,{smile:.5,browInner:.7,lookX:.2,jawOpen:.3,lowerLip:.3})
  assert.deepEqual(s.head.rawExpression,{eyeLookInL:.3})
  assert.equal(currentChoice(s,[bite]),null)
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

test('apply and undo: one click is one commit edit; Undo brings the matched mouth back',()=>{
  const ctx=editor({name:'T',head:{expression:{smile:.5,upperLip:.25},rawExpression:{},values:{mouthWidth:16,jaw:2}},look:{skin:1}})
  const before=structuredClone(ctx.s)
  const choices=[
    {family:'matched',expression:{smile:.5,upperLip:.25},raw:{},mouthWidth:16},
    {family:'bite',expression:{smile:.5,upperLip:.5},raw:{mouthLowerLipBiteL:1,mouthLowerLipBiteR:0},mouthWidth:12}]
  assert.equal(currentChoice(ctx.s,choices),'matched')
  assert.equal(chooseMouth(ctx,choices[1]),true)
  assert.deepEqual(ctx.edits,[{phase:'commit',options:{panel:true}}])
  assert.deepEqual(ctx.s,{name:'T',head:{expression:{smile:.5,upperLip:.5},rawExpression:{mouthLowerLipBiteL:1,mouthLowerLipBiteR:0},
    values:{mouthWidth:12,jaw:2}},look:{skin:1}})
  assert.equal(currentChoice(ctx.s,choices),'bite')
  ctx.travel(-1)
  assert.deepEqual(ctx.s,before)
  assert.equal(currentChoice(ctx.s,choices),'matched')
  ctx.travel(1)
  assert.equal(currentChoice(ctx.s,choices),'bite')
  ctx.loading=true
  assert.equal(chooseMouth(ctx,choices[0]),false)
  assert.equal(ctx.edits.length,1)
})

test('apply: without a fitted width the width stays; a closed detected mouth shows as Matched, not Closed',()=>{
  const s={head:{expression:{},rawExpression:{},values:{mouthWidth:7}}}
  applyMouthChoice(s,{family:'open',expression:{jawOpen:.3},raw:{}})
  assert.deepEqual(s.head,{expression:{jawOpen:.3},rawExpression:{},values:{mouthWidth:7}})
  const head={expression:{smile:.5},rawExpression:{},values:{mouthWidth:3}}
  assert.equal(currentChoice({head},[{family:'closed',expression:{smile:.5},raw:{},mouthWidth:3},{family:'matched',expression:{smile:.5},raw:{},mouthWidth:3}]),'matched')
})

// The contact measure itself (mouth-masks.js contactColumns) on hand-built
// surfaces, 10 columns wide (x 300-310) in a 640 x 768 probe, rect x 280-360,
// y 360-420. Boxes are [top row, bottom row, depth (NDC z, nearer is lower)].
function masks({incisors=[],lower=[],lips=[],partialBand=false}){
  const view=new OrthographicCamera(-1,1,1,-1,.1,10);view.position.z=5;view.updateMatrixWorld();view.updateProjectionMatrix()
  const crowns=buildDentition().crowns,up=crowns[5].first,low=crowns.findIndex(c=>c.lower)
  const lowFirst=crowns[low].first
  function mesh(groups,lip){
    const g=new BufferGeometry(),p=[],index=[],band=[]
    for(const [start,boxes] of groups){
      while(index.length<start)index.push(0)
      for(const [top,bottom,z=0] of boxes){
        const k=p.length/3
        for(const [x,y] of [[300,top],[310,top],[310,bottom],[300,bottom]])p.push(...new Vector3(x/320-1,1-y/384,z).unproject(view).toArray())
        index.push(k,k+1,k+2,k,k+2,k+3)
        // A partial band marks one vertex in three of each triangle as lower lip.
        band.push(...[[1,-1,1],partialBand?[1,1,1]:[1,-1,1],partialBand?[1,1,1]:[1,-1,1],partialBand?[1,1,1]:[1,-1,1]].flat())
      }
    }
    g.setAttribute('position',new Float32BufferAttribute(p.length?p:[0,0,0],3))
    g.setIndex(index)
    if(lip)g.setAttribute('lipBand',new Float32BufferAttribute(band.length?band:[0,0,0],3))
    else g.userData.dental=true
    return new Mesh(g)
  }
  const teeth=mesh([[up,incisors],[lowFirst,lower]],false)
  const figure={mesh:mesh([[0,lips]],true),group:{getObjectByName:()=>teeth}}
  return contactColumns(figure,{mouthRect:{x:280,y:360,w:80,h:60},canvas:{width:640,height:768},view})
}

test('contact masks: per column, the lowest incisor edge and the first lower-lip row below it',()=>{
  // Touching: lip starts on the row below the incisor edge.
  assert.deepEqual(masks({incisors:[[370,384]],lips:[[384,410]]}),{paired:10,touching:10})
  // A one-row gap pairs but does not touch.
  assert.deepEqual(masks({incisors:[[370,384]],lips:[[385,410]]}),{paired:10,touching:0})
  // A second incisor row lower down starts the column again: the lip below it touches.
  assert.deepEqual(masks({incisors:[[370,380],[390,395]],lips:[[385,390],[395,410]]}),{paired:10,touching:10})
  // Depth-tested: an incisor behind the lip does not cover it.
  assert.deepEqual(masks({incisors:[[370,384],[390,430,.5]],lips:[[384,430,0]]}),{paired:10,touching:10})
  // Lower teeth are not incisors: an edge stays on the upper incisor.
  assert.deepEqual(masks({incisors:[[370,384]],lower:[[384,386]],lips:[[386,410]]}),{paired:10,touching:0})
  // Skin counts as lip only where most of a triangle's vertices are in the vermilion band.
  assert.deepEqual(masks({incisors:[[370,384]],lips:[[384,410]],partialBand:true}),{paired:0,touching:0})
  // No incisor: nothing pairs.
  assert.deepEqual(masks({lips:[[384,410]]}),{paired:0,touching:0})
})

test('missing corner target skips all smile probes and keeps mapped pull',async()=>{
  const {fitSmileScale}=await import(ROOT+'src/app/auto-align/fit-iris.js')
  const state={head:{expression:{smile:.8}}}
  assert.equal(await fitSmileScale({},state,{open:.2,mouth:.5},null,async()=>{}),undefined)
  assert.equal(state.head.expression.smile,.8)
})

test('photo smile keeps pull despite excess width and fits independent vertical channels',async()=>{
  const {fitSmileScale}=await import(ROOT+'src/app/auto-align/fit-iris.js')
  const state={look:{},head:{expression:{smile:.6},rawExpression:{eyeLookInL:.2}}}
  const renderer={shadowMap:{},getRenderTarget:()=>null,setRenderTarget(){},clear(){},readRenderTargetPixels(){},
    render(){assert.equal(this.shadowMap.needsUpdate,true);this.shadowMap.needsUpdate=false}}
  const ctx={stage:{renderer,figure:{group:{position:new Vector3()},update(){}},scene:{}},
    body:{jointNames:['head']},fitIdentity:()=>({joints:[0,1,0]})}
  const pt=(x,y)=>({x,y})
  let i=0
  globalThis.stubDetect=async()=>({points:{33:pt(-2,1),263:pt(2,1),61:pt(-1,0),291:pt(1,i++?.24:0),13:pt(0,0),14:pt(0,0),
    133:pt(-1,1),362:pt(1,1),159:pt(-1,1.2),145:pt(-1,1),386:pt(1,1.2),374:pt(1,1)}})
  const fit=await fitSmileScale(ctx,state,{open:.2,mouth:.3,smileTarget:{left:.12,right:0,mild:false}},null,async()=>{})
  assert.equal(fit.state.head.expression.smile,.6)
  assert.deepEqual(fit.state.head.rawExpression,{eyeLookInL:.2,mouthCornerUpL:1,mouthCornerUpR:0})
  assert.deepEqual(state.head.rawExpression,{eyeLookInL:.2})
  assert.equal(renderer.shadowMap.needsUpdate,true)
})

test('picker fits and previews every mouth option with the matched vertical lift',async()=>{
  const state={head:{expression:{smile:.6},rawExpression:{mouthCornerUpL:.42,mouthCornerUpR:.15}}}
  const check=s=>assert.equal(s.head.rawExpression.mouthCornerUpL,.42)
  await prepareChoices({state,start:0,widthTarget:.5},{
    side:s=>{check(s);return null},thumbnail:check,width:check,contact:(c,s)=>{check(s);assert.equal(c.raw.mouthCornerUpR,.15)}})
})

test('corner fitting leaves manual overrides and post-rig smile styles alone',async()=>{
  const {fitSmileScale}=await import(ROOT+'src/app/auto-align/fit-iris.js')
  const keys=['mouthCornerPullL','mouthCornerUpR','mouthCornerDownL','CTRL_expressions.mouthCornerWideR','mouthCornerNarrowL']
  for(const head of [{smileStyle:{curve:.35}},...keys.map(k=>({rawExpression:{[k]:.3}}))]){
    const state={head:{...head,expression:{smile:.75}}}
    assert.equal(await fitSmileScale({},state,{smileTarget:{left:.1,right:.15}},null,async()=>{}),undefined)
  }
})

test('discarding a fresh smile probe cannot change the downstream mouth width',async()=>{
  async function run(discard){
    const ctx=stage(),renderer=ctx.stage.renderer
    const state={head:{expression:{smile:.6},values:{mouthWidth:0}},look:{}}
    // Stand-in for a stale viewport shadow, refreshed only on a requested draw.
    let bias=.02
    renderer.render=()=>{
      if(renderer.shadowMap.needsUpdate)bias=0
      renderer.shadowMap.needsUpdate=false
    }
    globalThis.stubDetect=async()=>{
      const span=.6+.001*ctx.widths.at(-1)+bias
      return {points:{33:pt(0,1),263:pt(1,1),61:pt(0,0),291:pt(span,0)}}
    }
    if(discard){
      const probe=frontProbe(ctx,state,null,true,true)
      try{await probe.readState(state)}finally{probe.dispose()}
    }
    return (await fitMouthWidth(ctx,state,.63,null,async()=>{}))?.result.value
  }
  assert.deepEqual([await run(false),await run(true)],[30,30])
})

test('only parity B probes and discards the candidate without changing the fit',async()=>{
  const {pathDeps}=await import(ROOT+'scripts/qa/match-eval/probe-path.js')
  for(const arm of ['A','B']){
    const ctx=stage(),state={head:{values:{mouthWidth:0},expression:{smile:.4}},look:{}}
    const record={arm,probed:false}
    const fit={state,info:{}},defaults={appearance:async()=>fit}
    const deps={...defaults,...pathDeps(defaults,record,()=>null)}
    assert.equal(await deps.appearance(ctx,state,null,null,'all'),fit)
    assert.equal(record.probed,arm==='B')
    assert.equal(ctx.shadows.length,arm==='A'?0:2)
    assert.equal(state.head.expression.smile,.4)
  }
})

test('meshSpans measures neutral 3D millimetres and posed world-to-camera pixels',async()=>{
  const {meshSpans}=await import(ROOT+'scripts/qa/match-eval/probe-path.js')
  const {Matrix4}=await import('three')
  const rest=new Float64Array(18000*3),positions=new Float64Array(rest.length)
  rest.set([.003,.004,.012],6135*3)
  positions.set([.125,0,1],6135*3)
  positions.set([0,.125,2],3896*3)
  const settings={expression:{smile:.7},rawExpression:{mouthCornerUpL:.4},preset:'test'}
  const anchor=new Float64Array(1)
  const head={mirrorVertex:v=>v+100,apply:(model,s)=>{
    assert.equal(model.positions,anchor)
    assert.deepEqual(s,{expression:{},rawExpression:{},preset:'test'})
    return {head:{anchor:rest}}
  }}
  const ctx={body:{head,anchor},s:{head:settings},stage:{figure:{mesh:{matrixWorld:new Matrix4().makeScale(2,3,1)}}}}
  const view={projectionMatrix:new Matrix4().makeScale(.5,.25,1),matrixWorldInverse:new Matrix4().makeTranslation(2,4,0)}
  const result=meshSpans(ctx,{positions},view)
  assert.equal(result.neutralMM.mouthWidth,13)
  assert.equal(result.posedPx.mouthWidth,40)
  assert.equal(result.posedPx.outerEyes,36)
  assert.deepEqual(result.camera,[.5,0,0,0,0,.25,0,0,0,0,1,0,1,1,0,1])
  assert.equal(settings.expression.smile,.7)
})

test('corner bite masks follow the projected anatomical left even in a mirrored frame',async()=>{
  const {measureSides}=await import(ROOT+'src/app/auto-align/mouth-masks.js')
  const mask=Uint8Array.from([0,0,1,1, 0,0,1,1, 0,0,1,1, 3,3,3,0, 3,3,3,3])
  const a=measureSides(mask,4,5,2,true)
  assert.deepEqual(a.L,{touching:1,visible:1,incisor:3,height:1.5,clear:1,lower:0})
  assert.deepEqual(a.R,{touching:0,visible:0,incisor:0,height:2,clear:2,lower:0})
  const flipped=mask.map((_,i)=>mask[i^3])
  assert.deepEqual(measureSides(flipped,4,5,2,false),a)
})

test('side choices preserve smile edits, reject wrong-side width and undo in one click',async()=>{
  const {sideCandidates}=await import(ROOT+'src/app/match-image/mouth-poses.js')
  const {sideScore}=await import(ROOT+'src/app/match-image/mouth-picker.js')
  const on={touching:20,visible:15,incisor:80,height:5,clear:3,lower:0}
  const off={touching:0,visible:0,incisor:0,height:10,clear:23,lower:0}
  assert.ok(sideScore(on,off,10)>sideScore(on,{...off,height:8,clear:15},10))
  assert.equal(sideScore(off,on,10),null)
  assert.equal(sideScore(on,{...off,height:3},10),null)
  const state={head:{expression:{smile:.6,upperLip:.8},rawExpression:{mouthCornerUpR:.33},values:{mouthWidth:10}}}
  for(const [side,id] of [['L','biteLeft'],['R','biteRight']]){
    const other=side==='L'?'R':'L'
    const poses=sideCandidates(state.head.expression,side)
    assert.deepEqual(poses[0].expression,{smile:.6})
    assert.deepEqual(poses[0].raw,{['mouthLowerLipBite'+side]:1,['mouthUpperLipRaise'+side]:.35})
    for(const c of poses)assert.ok(Object.keys(c.raw).every(k=>k.endsWith(side)))
    const prepared=['matched','bite','closed','smile','open'].map(family=>({family,thumbnail:null}))
    const result=await prepareChoices({state,start:4,widthTarget:.6,prepared},{
      side:s=>{
        const raw=s.head.rawExpression
        assert.equal(raw.mouthCornerUpR,.33)
        const chosen=raw.mouthLowerLipBiteL?'L':raw.mouthLowerLipBiteR?'R':null
        if(!chosen)return {L:off,R:off}
        const left=(chosen==='L')!==(s.head.values.mouthWidth===18)
        return left?{L:on,R:off}:{R:on,L:off}
      },
      width:async()=>18,thumbnail:async()=>null})
    const choice=result.find(c=>c.family===id)
    assert.equal(choice.mouthWidth,4)
    const ctx=editor(structuredClone(state))
    ctx.s.head.rawExpression.mouthCornerUpR=.71
    ctx.s.head.expression.smile=.77
    ctx.s.head.expression.lookY=.4
    const before=structuredClone(ctx.s)
    chooseMouth(ctx,choice)
    assert.equal(ctx.s.head.rawExpression['mouthLowerLipBite'+side],1)
    assert.equal(ctx.s.head.rawExpression['mouthLowerLipBite'+other],undefined)
    assert.equal(ctx.s.head.rawExpression.mouthCornerUpR,.71)
    assert.deepEqual(ctx.s.head.expression,{smile:.77,lookY:.4})
    ctx.travel(-1)
    assert.deepEqual(ctx.s,before)
  }
})

test('a corner bite needs target-side contact and retains at least 80% free lip height',async()=>{
  const {sideScore}=await import(ROOT+'src/app/match-image/mouth-picker.js')
  const on={touching:20,visible:15,incisor:80,height:6,clear:2,lower:0}
  const off={touching:2,visible:1,incisor:4,height:8,clear:16,lower:0}
  assert.equal(sideScore(on,off,10),63)
  assert.equal(sideScore(on,{...off,height:7.99},10),null)
  assert.equal(sideScore(on,{...off,visible:15},10),null)
  assert.equal(sideScore({...on,touching:2},off,10),null)
  assert.equal(sideScore(on,off,0),null)
  assert.equal(sideScore(null,off,10),null)
})

test('side switching clears prefixed pressure and local raise without disturbing unrelated overrides',()=>{
  const s={head:{expression:{smile:.75},rawExpression:{'CTRL_expressions.mouthUpperLipRaiseR':.6,
    'CTRL_expressions.mouthLowerLipBiteR':1,'CTRL_expressions.mouthCornerUpR':.4}}}
  const left={family:'biteLeft',expression:{},raw:{mouthLowerLipBiteL:1,mouthUpperLipRaiseL:.35}}
  applyMouthChoice(s,left)
  assert.deepEqual(s.head.rawExpression,{'CTRL_expressions.mouthCornerUpR':.4,...left.raw})
  assert.equal(currentChoice(s,[left]),'biteLeft')
  applyMouthChoice(s,{family:'matched',expression:{},raw:{}},[left])
  assert.deepEqual(s.head.rawExpression,{'CTRL_expressions.mouthCornerUpR':.4})
})

test('mirrored mouth masks lead to the same anatomical buttons and commits',async()=>{
  const {measureSides}=await import(ROOT+'src/app/auto-align/mouth-masks.js')
  const state={head:{expression:{smile:.55},rawExpression:{mouthCornerUpL:.25},values:{mouthWidth:0}}}
  for(const flip of [false,true]){
    const prepared=['matched','bite','closed','smile','open'].map(family=>({family,thumbnail:null}))
    const result=await prepareChoices({state,start:0,prepared},{
      side:s=>{
        const mask=new Uint8Array(20)
        mask.fill(3,12)
        for(const [x,k] of [[0,'R'],[2,'L']]){
          if(s.head.rawExpression['mouthLowerLipBite'+k])for(const y of [0,1,2])mask.fill(1,y*4+x,y*4+x+2)
        }
        return measureSides(flip?mask.map((_,i)=>mask[i^3]):mask,4,5,2,!flip)
      },thumbnail:async()=>null})
    const ctx=editor(structuredClone(state))
    for(const [id,side] of [['biteRight','R'],['biteLeft','L']]){
      chooseMouth(ctx,result.find(c=>c.family===id))
      assert.deepEqual(ctx.s.head.rawExpression,{mouthCornerUpL:.25,
        ['mouthLowerLipBite'+side]:1,['mouthUpperLipRaise'+side]:.35})
    }
  }
})

test('matched face uses welded mouth landmarks with a non-null fitted camera and split makeup mesh',async()=>{
  const {probeView}=await import(ROOT+'src/app/auto-align/probe-view.js')
  const camera={ortho:false,size:95,pivot:0,focal:68,frame:.28,yaw:6,pitch:-3,roll:1,x:0,y:0}
  const state={head:{expression:{smile:.55},values:{mouthWidth:14}},look:{creatorMaterials:{enabled:true}}}
  const ctx=stage()
  ctx.body.head={mirrorVertex:i=>i===6135?1234:0}
  const view=probeView(ctx,ctx.LIVE,camera,640,768)
  const point=(x,y,z=0)=>new Vector3(x/320-1,1-y/384,z).unproject(view).toArray()
  const {figure}=ctx.stage
  const welded=figure.geometry=new BufferGeometry()
  const positions=new Float32Array(6200*3)
  positions.set(point(400,400),6135*3)
  positions.set(point(240,400),1234*3)
  positions.set(point(320,400),2905*3)
  welded.setAttribute('position',new Float32BufferAttribute(positions,3))
  // The display buffer has UV splits. Those same numeric indices are
  // nowhere near the seam. Its actual mouth triangles are still correct.
  const display=new BufferGeometry(),p=new Float32Array(6300*3)
  p.set(point(10,50),2905*3);p.set(point(11,50),6135*3);p.set(point(9,50),1234*3)
  p.set([...point(280,402),...point(360,402),...point(360,417),...point(280,417)])
  display.setAttribute('position',new Float32BufferAttribute(p,3))
  display.setAttribute('lipBand',new Float32BufferAttribute(Array(6300).fill([1,-1,1]).flat(),3))
  display.setIndex([0,1,2,0,2,3])
  const teeth=new BufferGeometry()
  teeth.userData.dental=true
  teeth.setAttribute('position',new Float32BufferAttribute([...point(324,394),...point(352,394),...point(352,402),...point(324,402)],3))
  teeth.setIndex([...Array(buildDentition().crowns[5].first).fill(0),0,1,2,0,2,3])
  ctx.stage.figure={...figure,mesh:new Mesh(display),group:{position:new Vector3(),getObjectByName:()=>new Mesh(teeth)}}
  const probe=mouthChoiceProbe(ctx,state,camera)
  try{
    const {L,R}=probe.side(state)
    assert.equal(L.touching,28)
    assert.equal(R.touching,0)
    assert.ok(R.height>5)
    // Reflect the actual camera in clip space, leaving the rig and the
    // dental geometry unchanged. Contact must still be anatomical left.
    const {sideContacts}=await import(ROOT+'src/app/auto-align/mouth-masks.js')
    const read=()=>sideContacts(ctx.stage.figure,{view,canvas:{width:640,height:768}},ctx.body.head)
    const counts=()=>{const m=read();return [m.L.touching,m.R.touching]}
    assert.deepEqual(counts(),[28,0])
    for(const i of [0,4,8,12])view.projectionMatrix.elements[i]*=-1
    view.projectionMatrixInverse.copy(view.projectionMatrix).invert()
    assert.deepEqual(counts(),[28,0])
    const count=ctx.widths.length
    assert.equal(probe.side(state).L.touching,28)
    assert.equal(ctx.widths.length,count)
    probe.side({...state,head:{...state.head,values:{mouthWidth:12}}})
    assert.equal(ctx.widths.length,count+1)
    assert.ok(ctx.isLive())
  }finally{probe.dispose()}
})

test('picker reuses matched and width reads only for the identical pose in one preparation',async()=>{
  const ctx=stage(),state={head:{values:{mouthWidth:0},expression:{smile:.4},rawExpression:{}},look:{}}
  const probe=mouthChoiceProbe(ctx,state,null)
  let reads=0
  globalThis.stubDetect=async()=>{
    reads++
    const p=face()
    p[291].x=p[61].x+.45*(.6+.001*ctx.widths.at(-1))
    return {points:p}
  }
  try{
    await probe.thumbnail(state)
    await probe.contact({expression:state.head.expression,raw:{}},state)
    assert.equal(reads,1)
    const width=await probe.width(state,.63,()=>{})
    assert.equal(width,30)
    assert.equal(reads,4)
    const fitted={...state,head:{...state.head,values:{mouthWidth:width}}}
    await probe.thumbnail(fitted)
    assert.equal(reads,4)
    await probe.thumbnail({...fitted,head:{...fitted.head,rawExpression:{mouthLowerLipBiteL:1}}})
    assert.equal(reads,5)
    assert.equal(ctx.isLive(),true)
  }finally{probe.dispose()}
})

test('both side searches start only after an idle boundary following all original thumbnails',async()=>{
  const events=[]
  await prepareChoices({state:{head:{expression:{}}},start:0},{
    contact:async()=>({contact:{paired:1,touching:1}}),
    thumbnail:async()=>null,shown:c=>events.push(c.family),
    idle:async()=>events.push('idle'),side:()=>{events.push('mask');return null}})
  assert.deepEqual(events.slice(0,7),['matched','bite','closed','smile','open','idle','mask'])
  assert.equal(events.filter(e=>e==='idle').length,1)
})

test('first five choices finish before side work, with no duplicate start or thumbnail render',async()=>{
  const ctx=stage(),state={head:{expression:{smile:.55},rawExpression:{},values:{mouthWidth:0}},look:{}}
  const probe=mouthChoiceProbe(ctx,state,null)
  let reads=0,firstSide
  const ready={}
  globalThis.stubDetect=async()=>{
    reads++
    assert.ok(ctx.isLive())
    const p=face()
    p[291].x=p[61].x+.45*(.6+.001*ctx.widths.at(-1))
    return {points:p}
  }
  try{
    await prepareChoices({state,start:0,widthTarget:.63},{
      contact:probe.contact,thumbnail:probe.thumbnail,
      width:(s,target)=>probe.width(s,target,()=>{}),
      idle:async()=>{firstSide=reads},
      side:()=>null,ready:c=>{ready[c.family]=reads}
    })
    assert.deepEqual(ready,{matched:0,bite:7,closed:10,smile:14,open:18})
    assert.equal(firstSide,18)
    assert.equal(reads,18)
  }finally{probe.dispose()}
})

test('the original five options keep live raises, including prefixed edits',()=>{
  for(const family of ['matched','closed','smile','bite','open']){
    const manual={mouthUpperLipRaiseL:.42,'CTRL_expressions.mouthUpperLipRaiseR':.65}
    const s={head:{expression:{smile:.6},rawExpression:{...manual}}}
    const c={family,expression:{},raw:{mouthUpperLipRaiseL:.12}}
    applyMouthChoice(s,c)
    assert.deepEqual(s.head.rawExpression,manual,family)
    assert.equal(currentChoice(s,[c]),family)
  }
})

test('original previews keep manual raises and side probes replace them',async()=>{
  const state={head:{expression:{smile:.6},rawExpression:{mouthUpperLipRaiseR:.42}}}
  const choices=await prepareChoices({state,start:0},{
    contact:async()=>({contact:{touching:1,paired:1}}),thumbnail:async()=>null,
    side:s=>{assert.equal(s.head.rawExpression.mouthUpperLipRaiseR,undefined);return null}})
  assert.deepEqual(choices.map(c=>c?.raw.mouthUpperLipRaiseR),[.42,.42,.42,.42,.42,undefined,undefined])
})

test('deep bite uses local roll only after width, preserves the free lip and cleans up on switch',async()=>{
  const state={head:{expression:{smile:.55},rawExpression:{mouthCornerUpL:.25},values:{mouthWidth:0}}}
  const prepared=['matched','bite','closed','smile','open'].map(family=>({family,thumbnail:null}))
  const free={height:10,touching:0,visible:0,clear:20,lower:0,incisor:0}
  const on={height:8,touching:20,visible:10,clear:0,lower:0,incisor:80}
  const samples=[]
  const options=await prepareChoices({state,start:0,widthTarget:.65,prepared},{
    thumbnail:async()=>null,width:async s=>{
      const r=s.head.rawExpression
      assert.equal(r.mouthLowerLipBiteL??r.mouthLowerLipBiteR,.85)
      return -12
    },
    side:s=>{
      const r=s.head.rawExpression
      const side=r.mouthLowerLipBiteL?'L':r.mouthLowerLipBiteR?'R':null
      const fitted=s.head.values.mouthWidth===-12
      // The free side is R for a left bite and L for a right bite.
      if(!side)return fitted?{L:free,R:free}:{L:{...free,height:11},R:{...free,height:9}}
      const roll=r['mouthLowerLipRollIn'+side]
      if(roll)samples.push([side,s.head.values.mouthWidth,roll])
      // The lighter pressure wins before width. Both tucks must restore full pressure.
      const pressure=r['mouthLowerLipBite'+side]
      if(roll)assert.equal(pressure,1)
      const bite=roll?{...on,height:6.8,visible:7}:{...on,incisor:pressure===.85?100:80}
      const oldHeight=side==='L'?(fitted?9:12):(fitted?9.5:9)
      const tuckHeight=side==='R'&&roll===.75?7.8:8
      const rest={...free,height:roll?tuckHeight:oldHeight}
      return side==='L'?{L:bite,R:rest}:{L:rest,R:bite}
    }})
  const left=options[5],right=options[6]
  assert.equal(left.roll,.75,'8 clears the fitted winner floor (7.2), but not the starting winner floor (9.6)')
  assert.equal(right.tucked,true,'8 clears the fitted closed floor (8), but not the starting closed floor (8.8)')
  assert.equal(right.roll,.5,'7.8 clears the fitted winner floor (7.6) but fails the closed floor (8)')
  assert.deepEqual([left.lift,right.lift],[.65,.65])
  assert.deepEqual(samples,[['L',-12,.75],['R',-12,.75],['R',-12,.5]])
  const ctx=editor(structuredClone(state))
  chooseMouth(ctx,left,options)
  assert.deepEqual(ctx.s.head.rawExpression,{mouthCornerUpL:.25,mouthUpperLipRaiseL:.65,mouthLowerLipBiteL:1,mouthLowerLipRollInL:.75})
  assert.equal(currentChoice(ctx.s,options),'biteLeft')
  chooseMouth(ctx,right,options)
  assert.deepEqual(ctx.s.head.rawExpression,{mouthCornerUpL:.25,mouthUpperLipRaiseR:.65,mouthLowerLipBiteR:1,mouthLowerLipRollInR:.5})
  ctx.travel(-1)
  assert.equal(currentChoice(ctx.s,options),'biteLeft')
  ctx.s.head.rawExpression.mouthLowerLipRollInL=.31
  assert.notEqual(currentChoice(ctx.s,options),'biteLeft')
  chooseMouth(ctx,{family:'open',expression:{jawOpen:.3},raw:{}},options)
  assert.deepEqual(ctx.s.head.rawExpression,{mouthCornerUpL:.25,mouthLowerLipRollInL:.31})
})

test('the second tuck probe waits for the pause after the first rejection',async()=>{
  const prepared=['matched','bite','closed','smile','open','biteRight'].map(family=>({family,thumbnail:null}))
  const free={height:10,touching:0,visible:0,clear:20,lower:0,incisor:0}
  const on={...free,height:8,touching:20,visible:10,incisor:80}
  const events=[]
  await prepareChoices({state:{head:{}},start:0,prepared},{
    thumbnail:async()=>null,
    pause:async()=>{
      if(!events.length)return
      await Promise.resolve()
      events.push('resumed')
    },
    side:s=>{
      const r=s.head.rawExpression
      if(r.mouthLowerLipRollInL)events.push(r.mouthLowerLipRollInL)
      return {L:r.mouthLowerLipBiteL?on:free,R:free}
    }})
  assert.deepEqual(events,[.75,'resumed',.5])
})

test('two failed tuck probes keep the original side pose and report its roll and lift',async()=>{
  const prepared=['matched','bite','closed','smile','open'].map(family=>({family,thumbnail:null}))
  const state={head:{rawExpression:{'CTRL_expressions.mouthLowerLipRollInR':.22}}}
  const free={height:10,touching:0,visible:0,clear:20,lower:0,incisor:0}
  const on={...free,height:8,touching:20,visible:10,incisor:80}
  const attempts=[]
  const options=await prepareChoices({state,start:0,prepared},{
    thumbnail:async()=>null,
    side:s=>{
      const r=s.head.rawExpression
      if(r.mouthLowerLipRollInL)attempts.push([r.mouthLowerLipRollInL,r.mouthUpperLipRaiseL])
      return {L:r.mouthLowerLipBiteL?on:free,R:r.mouthLowerLipBiteR?on:free}
    }})
  assert.deepEqual(attempts,[[.75,.65],[.5,.65]])
  assert.deepEqual(options.slice(5).map(c=>[c.roll,c.lift,!!c.tucked]),[[0,.35,false],[.22,.35,false]])
})

test('tuck requires 15% less lip, keeps 80% of both references, and rejects exposed lower crowns',async()=>{
  const {deeperContact}=await import(ROOT+'src/app/match-image/mouth-picker.js')
  const a={height:10,visible:10,lower:0,touching:14,incisor:60,clear:2}
  const b={height:10,visible:1,lower:0,touching:2,incisor:5,clear:20}
  const ok=(x={},y={},rest=10)=>deeperContact(a,b,{...a,height:8.5,visible:7,...x},{...b,height:8,...y},rest)
  assert.equal(ok(),true)
  assert.equal(ok({height:8.51}),false)
  assert.equal(ok({visible:6}),false)
  assert.equal(ok({},{height:7.99},9),false)
  assert.equal(ok({},{},10.01),false)
  assert.equal(ok({lower:1}),false)
  assert.equal(ok({},{lower:1}),false)
  assert.equal(ok({},{touching:15}),false)
})

test('tuck probes leave the free side alone and skip a manual roll on the bite side',async()=>{
  const {tuckCandidates}=await import(ROOT+'src/app/match-image/mouth-poses.js')
  const pose={expression:{smile:.53},raw:{mouthLowerLipBiteL:.85,mouthCornerUpR:.35,mouthLowerLipRollInR:.22}}
  const options=tuckCandidates(pose,'L')
  assert.deepEqual(options.map(c=>[c.raw.mouthLowerLipRollInL,c.raw.mouthUpperLipRaiseL]),[[.75,.65],[.5,.65]])
  for(const c of options){
    assert.equal(c.raw.mouthLowerLipBiteL,1)
    assert.deepEqual(c.expression,{smile:.53})
    assert.equal(c.raw.mouthLowerLipRollInR,.22)
    assert.equal(c.raw.mouthCornerUpR,.35)
  }
  assert.deepEqual(tuckCandidates(pose,'R'),[])
  assert.deepEqual(tuckCandidates({...pose,raw:{'CTRL_expressions.mouthLowerLipRollInL':0}},'L'),[])
})

test('Matched releases the picker roll and keeps manually posed opposite-side channels',()=>{
  const c={family:'biteLeft',expression:{},raw:{mouthLowerLipBiteL:1,mouthUpperLipRaiseL:.65,mouthLowerLipRollInL:.75},tucked:true}
  const s={head:{expression:{smile:.6},rawExpression:{mouthLowerLipRollInR:.3}}}
  const matched={family:'matched',expression:{},raw:{}}
  const before=structuredClone(s)
  applyMouthChoice(s,c,[matched,c])
  assert.equal(s.head.rawExpression.mouthLowerLipRollInL,.75)
  applyMouthChoice(s,matched,[matched,c])
  assert.deepEqual(s,before)
})

test('opening edits own raises only while active, support Undo and preserve other edits',()=>{
  const ctx=editor({head:{expression:{smile:.4},rawExpression:{mouthCornerUpR:.3},values:{mouthWidth:9}}})
  const before=structuredClone(ctx.s)
  const choice={family:'opening',expression:{lowerLip:.12},raw:{mouthUpperLipRaiseL:.2,mouthUpperLipRaiseR:.4},mouthWidth:9}
  chooseMouth(ctx,choice,[choice])
  assert.equal(currentChoice(ctx.s,[choice]),'opening')
  assert.deepEqual(ctx.s.head.rawExpression,{mouthCornerUpR:.3,...choice.raw})
  ctx.travel(-1)
  assert.deepEqual(ctx.s,before)
  ctx.travel(1)
  ctx.s.head.rawExpression.mouthUpperLipRaiseR=.77
  chooseMouth(ctx,{family:'closed',expression:{},raw:{}},[choice])
  assert.deepEqual(ctx.s.head.rawExpression,{mouthCornerUpR:.3,mouthUpperLipRaiseR:.77})
})

test('opening reads and masks leave the live project and figure untouched',async()=>{
  const {openingChoice}=await import(ROOT+'src/app/auto-align/opening-choice.js')
  const ctx=stage(),state={head:{expression:{smile:.4},rawExpression:{},values:{mouthWidth:7}},look:{}}
  const original=structuredClone(state)
  const info={state,opening:{gaps:Array(7).fill(.2),width:.6,corners:{L:.1,R:.1}}}
  await openingChoice(ctx,info,()=>{},async()=>({span:.4,centroid:0,leftFraction:.5}))
  assert.ok(ctx.isLive())
  assert.deepEqual(state,original)
  assert.ok(ctx.shadows.length>=2&&ctx.shadows.every(Boolean))
  assert.ok(ctx.widths.every(x=>x===7))
})

test('a picker shadow cannot leak into Capture if a different draw consumes the refresh',async()=>{
  const {DirectionalLight}=await import('three')
  const ctx=stage(),{renderer}=ctx.stage
  const key=new DirectionalLight()
  ctx.stage.light={activeKey:key}
  const live=key.shadow
  live.map={pose:'matched'}
  let disposed=0
  const targets=new Set()
  renderer.render=()=>{
    assert.equal(renderer.shadowMap.needsUpdate,true)
    targets.add(key.shadow)
    key.shadow.map??={dispose(){disposed++}}
    key.shadow.map.pose='probe'
    renderer.shadowMap.needsUpdate=false
  }
  const s={head:{expression:{upperLip:.4},values:{mouthWidth:0}},look:{}}
  const probe=mouthChoiceProbe(ctx,s,null)
  try{
    for(const pending of [false,true]){
      renderer.shadowMap.needsUpdate=pending
      await probe.thumbnail({...s,head:{...s.head,expression:{upperLip:pending?.2:.4}}})
      assert.equal(key.shadow,live)
      // A different scene can use the same renderer before the still.
      const dirty=renderer.shadowMap.needsUpdate
      renderer.shadowMap.needsUpdate=false
      assert.equal(key.shadow.map.pose,'matched')
      assert.equal(dirty,pending)
    }
  }finally{probe.dispose()}
  assert.equal(targets.size,1)
  assert.equal(disposed,1)
})

test('a failed isolated draw restores the active shadow and pending refresh before returning',async()=>{
  const {SpotLight}=await import('three')
  const ctx=stage(),key=new SpotLight(),live=key.shadow
  ctx.stage.light={activeKey:key}
  ctx.stage.renderer.render=()=>{
    assert.notEqual(key.shadow,live)
    throw Error('lost frame')
  }
  const state={head:{expression:{},values:{mouthWidth:0}},look:{}}
  const probe=frontProbe(ctx,state,null,true,true,{privateShadow:true})
  try{assert.throws(()=>probe.readState(state),/lost frame/)}
  finally{probe.dispose()}
  assert.equal(key.shadow,live)
  assert.equal(ctx.stage.renderer.shadowMap.needsUpdate,false)
  assert.ok(ctx.isLive())
})

test('aborting a pending parser terminates its worker without waiting for a message',async()=>{
  const {workerBand}=await import(ROOT+'src/app/auto-align/opening-choice.js')
  const controller=new AbortController()
  let terminated=0
  const worker={postMessage(){},terminate(){terminated++}}
  const result=workerBand(worker,{},new ArrayBuffer(8),controller.signal)
  controller.abort()
  await assert.rejects(result,{name:'AbortError'})
  assert.equal(terminated,1)
})

test('depth rejection discards impossible exposures before an RGB read',async()=>{
  const {rejectMask}=await import(ROOT+'src/app/auto-align/opening-choice.js')
  const mask=Uint8Array.of(3,1,0,2,2)
  assert.equal(rejectMask(mask,2),false)
  assert.equal(rejectMask(mask,1),true)
  assert.equal(rejectMask(mask,0),true)
  assert.equal(rejectMask(Uint8Array.of(1,1,3),1),true)
  assert.equal(rejectMask(Uint8Array.of(0,3),0),true)
  assert.equal(rejectMask(Uint8Array.of(1,3),0),false)
})

test('every depth rejection also fails the full preview search at lower-pixel boundaries',async()=>{
  const {rejectMask}=await import(ROOT+'src/app/auto-align/opening-choice.js')
  const {searchOpening}=await import(ROOT+'src/app/match-image/opening.js')
  const {toothBand}=await import(ROOT+'src/app/match-image/seam.js')
  // Stack lower pixels in one column so span cannot mask an area regression.
  const sample=(g,mask)=>{
    const band=k=>toothBand(mask,{x:0,y:0,w:2},2,10,{x:0,y:0,dx:.5,dy:0},k)
    return {width:.6,corners:{L:.1,R:.1},gaps:Array(7).fill(g),teeth:{all:band(0),lower:band(2)}}
  }
  for(const [before,after,upper,accept] of [
    [0,0,true,true],[0,0,false,false],[0,1,true,false],[1,0,true,false],
    [1,1,false,true],[1,2,true,false],[4,3,true,true],[4,4,true,true],[4,5,true,false]
  ]){
    const pixels=n=>Uint8Array.from([3,0,...Array(n).fill([2,0]).flat()])
    const mask=pixels(after)
    if(upper)mask[0]=1
    const original=sample(.05,pixels(before)),trial=sample(.2,mask)
    const target={...trial,band:{span:.2,centroid:.5,leftFraction:1}}
    const result=await searchOpening({},target,async(_,name)=>name==='Current'?original:trial)
    assert.equal(rejectMask(mask,before),!accept)
    assert.equal(result.changed,accept,`lower ${before} -> ${after}, upper ${upper}`)
  }
})
