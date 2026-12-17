import {test} from 'node:test'
import assert from 'node:assert/strict'
import {matchImage} from '../../src/app/match-image/index.js'
import {face,scene,paintHair} from './fixtures/match-image.mjs'

globalThis.window??=new EventTarget()

test('hair pigment: accent and roots follow the sample; sheen capped for dark hair only',async()=>{
  const {pigmentGroom}=await import('../../src/app/match-image/hair-pigment.js')
  const pack={cut:'custom',accent:'#352924',rootColor:'#211b17',gloss:36,strandChroma:94}
  assert.deepEqual(pigmentGroom(pack,'#090804'),{...pack,accent:'#090804',rootColor:'#090804',gloss:10})
  // Brown (luma ~79): the style's own gloss stays.
  assert.equal(pigmentGroom(pack,'#6b4a33').gloss,36)
  // Never raises gloss; a groom without gloss keeps none.
  assert.equal(pigmentGroom({...pack,gloss:6},'#090804').gloss,6)
  assert.equal('gloss' in pigmentGroom({accent:'#fff'},'#000000'),false)
  assert.equal(pigmentGroom({accent:'#fff'},'#000000').accent,'#000000')
  assert.equal(pigmentGroom(pack,'black'),pack)
  assert.equal(pigmentGroom(null,'#000000'),null)
})

test('a library cut applied from a photo takes the sampled colour in its accent, roots and sheen',async()=>{
  const hairScene=scene(),base=face({height:.32})
  const pts=base.points.map((p,i)=>hairScene.points[i]??p)
  const width=200,height=200,data=new Uint8Array(width*height)
  const cx=(pts[234].x+pts[454].x)/2,rx=Math.abs(pts[454].x-pts[234].x)/2,top=pts[10].y,chin=pts[152].y,cy=(top+chin)/2,ry=(top-chin)/2
  for(let v=0;v<height;v++)for(let u=0;u<width;u++){
    const x=(u+.5)/width-.5,y=.5-(v+.5)/height
    data[v*width+u]=((x-cx)/rx)**2+((y-cy)/ry)**2>1&&Math.abs(x-cx)<rx*2.2?1:0
  }
  const found={pose:null,face:{...base,points:pts},hair:{width,height,data}}
  const s={engine:'epic',attachments:{},head:{},look:{skin:'#c',hairColor:'#4f392c',hair:'none'},angles:{}}
  const ctx={s,loading:false,pending:null,motion:{active:false},fixed:false,dom:{busy:{textContent:''}},snapshot:()=>structuredClone(ctx.s),
    async task(_,fn){ctx.loading=true;try{return await fn()}finally{ctx.loading=false}},edit(w){w(ctx.s)},notify(){}}
  const style={source:'epic',cut:'Hair_M_BobStraight',id:'epic:Hair_M_BobStraight',name:'Bob Straight',length:'medium',fringe:false}
  await matchImage(ctx,{name:'p.jpg',type:'image/jpeg'},{decode:async()=>({image:{},release(){}}),detect:async()=>found,locked:async()=>false,bodyHeight:()=>1.7,
    pixels:()=>paintHair(hairScene.pixels,found.hair),
    compute:async(_,[pair],f,scope,{base})=>({results:[],outcome:{state:base,placements:[[pair.key,{x:0,height:.3}]],changed:[]}}),
    appearance:async(_,state)=>({state,info:{skin:{changed:0}}}),
    hairStyles:async()=>[style],
    groomFor:async()=>({groom:{cut:'Hair_M_BobStraight',accent:'#bc6746',rootColor:'#302522',gloss:36},item:null})})
  const g=ctx.s.look.groom
  assert.equal(ctx.s.look.hairColor,'#34221a')
  assert.deepEqual([g.accent,g.rootColor],['#34221a','#34221a'])
  // Sample luma ~36: cap 43 is above the style's 36, so the sheen stays.
  assert.equal(g.gloss,36)
})

test('squint: the part a smile explains is not applied again',async()=>{
  const {expressionFromBlendshapes}=await import('../../src/app/match-image/expression.js')
  const b=(sq,sm)=>({eyeSquintLeft:sq,eyeSquintRight:sq,mouthSmileLeft:sm,mouthSmileRight:sm})
  assert.equal(expressionFromBlendshapes(b(.1,.51)).squint,undefined)
  assert.equal(expressionFromBlendshapes(b(.6,.2)).squint,.5)
  assert.equal(expressionFromBlendshapes(b(.3,0)).squint,.3)
  // A negative remainder is no squint at all, not a zero entry.
  assert.equal('squint' in expressionFromBlendshapes(b(.12,.9)),false)
})

test('eye opening: lid gap over corner span, both eyes averaged',async()=>{
  const {eyeOpening}=await import('../../src/app/auto-align/eye-open.js')
  const p=[];const eye=(a,b,t,l,cx,w,g)=>{p[a]={x:cx-w/2,y:0};p[b]={x:cx+w/2,y:0};p[t]={x:cx,y:g/2};p[l]={x:cx,y:-g/2}}
  eye(33,133,159,145,-.1,.1,.03);eye(263,362,386,374,.1,.1,.04)
  assert.equal(eyeOpening(p),.35)
  assert.equal(eyeOpening([]),null)
})

test('smile scale: keep the scale whose render matches the photo eyes and mouth, only on a clear gain',async()=>{
  const {chooseSmileScale,mouthSpan,SMILE_SCALES}=await import('../../src/app/auto-align/eye-open.js')
  // A rig smile closes the eyes and widens the mouth linearly with its scale.
  const render=k=>({open:.35-.04*k,mouth:.56+.08*k})
  const seen=[]
  const r=await chooseSmileScale({open:.33,mouth:.6},async k=>{seen.push(k);return render(k)})
  assert.deepEqual(seen,SMILE_SCALES)
  assert.equal(r.scale,.5)
  assert.deepEqual(r.before,{open:.31,mouth:.64})
  // Already matched at full scale, or a gain below the margin: unchanged.
  assert.equal(await chooseSmileScale({open:.31,mouth:.64},async k=>render(k)),null)
  assert.equal(await chooseSmileScale({open:.31,mouth:.635},async k=>render(k)),null)
  // A gain smaller than the margin (0.0016 here) is not taken.
  assert.equal(await chooseSmileScale({open:.3155,mouth:.6305},async k=>render(k)),null)
  // Eyes alone would pick 0.25; with the mouth (0.62 at 0.75) the combined error picks 0.75.
  assert.equal((await chooseSmileScale({open:.34,mouth:.62},async k=>render(k))).scale,.75)
  // No measurement at full scale: no decision.
  assert.equal(await chooseSmileScale({open:.33,mouth:.6},async k=>k===1?null:render(k)),null)
  const p=[];p[61]={x:-.3,y:0};p[291]={x:.3,y:0};p[33]={x:-.5,y:0};p[263]={x:.5,y:0}
  assert.equal(mouthSpan(p),.6)
})

test('mouth width: photo and model ratios, conservative search',async()=>{
  const {photoMouthRatio,modelMouthRatio,fitMouthWidth,MOUTH_RANGE,CORNER,EYE_OUTER}=await import('../../src/app/match-image/mouth.js')
  const pts=[];pts[61]={x:-.3,y:0};pts[291]={x:.3,y:0};pts[33]={x:-.5,y:.4};pts[263]={x:.5,y:.4}
  assert.equal(photoMouthRatio(pts),.6)
  assert.equal(photoMouthRatio([]),null)
  const mirror=i=>i+100000
  const positions=w=>{const a=new Float32Array(3*200000);a[3*CORNER]=w;a[3*mirror(CORNER)]=-w;a[3*EYE_OUTER]=1;a[3*mirror(EYE_OUTER)]=-1;return a}
  assert.ok(Math.abs(modelMouthRatio(positions(.32),mirror)-.32)<1e-6)
  // Corner half-width .32 at 0, .002 per slider unit.
  const evaluate=s=>positions(.32+.002*(s.head.values?.mouthWidth??0))
  const state={head:{values:{}}}
  assert.equal(fitMouthWidth(state,.3,evaluate,mirror).value,-10)
  const far=fitMouthWidth(state,.2,evaluate,mirror)
  assert.deepEqual([far.value,far.before,far.after],[-MOUTH_RANGE,.32,.28])
  assert.equal(fitMouthWidth(state,null,evaluate,mirror),null)
})

test('the front face fit gets the photo eye opening, and the mouth width only for a posed mouth',async()=>{
  const {faceTargets}=await import('../../src/app/match-image/index.js')
  const f=face()
  const still=faceTargets({...f,blendshapes:{}})
  assert.ok(still.eyeOpen>0&&!('mouthWidth' in still))
  const smiling=faceTargets({...f,blendshapes:{mouthSmileLeft:.6,mouthSmileRight:.6}})
  assert.ok(smiling.mouthWidth>0)
})
