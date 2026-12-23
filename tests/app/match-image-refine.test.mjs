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
  const style={source:'library',id:'library:bob',name:'Bob',length:'medium',fringe:false}
  await matchImage(ctx,{name:'p.jpg',type:'image/jpeg'},{decode:async()=>({image:{},release(){}}),detect:async()=>found,locked:async()=>false,bodyHeight:()=>1.7,
    pixels:()=>paintHair(hairScene.pixels,found.hair),
    compute:async(_,[pair],f,scope,{base})=>({results:[],outcome:{state:base,placements:[[pair.key,{x:0,height:.3}]],changed:[]}}),
    appearance:async(_,state)=>({state,info:{skin:{changed:0}}}),
    hairStyles:async()=>[style],
    groomFor:async()=>({groom:{cut:'custom',strandOnly:true,pending:false,accent:'#bc6746',rootColor:'#302522',gloss:36},item:{id:'wig-bob',name:'Bob.hair'}}),
    attachGroom:async()=>{}})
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

test('mouth width: the photo span, and the slider chosen on detector reads of the render',async()=>{
  const {photoMouthRatio,chooseMouthWidth}=await import('../../src/app/match-image/mouth.js')
  const pts=[];pts[61]={x:-.3,y:0};pts[291]={x:.3,y:0};pts[33]={x:-.5,y:.4};pts[263]={x:.5,y:.4}
  assert.equal(photoMouthRatio(pts),.6)
  assert.equal(photoMouthRatio([]),null)
  // A render reading 0.7731 at slider 5, 0.0007 per unit (harris-like).
  const reads=[]
  const linear=(at,slope)=>async v=>{reads.push(v);return +(at+slope*(v-5)).toFixed(6)}
  assert.deepEqual(await chooseMouthWidth(.7801,5,linear(.7731,.0007)),{value:15,start:5,before:.7731,after:.7801,target:.7801})
  // Start, both range ends, then the chosen value.
  assert.deepEqual(reads,[5,-35,45,15])
  // Off the grid: the line says +8.6, the nearest MOUTH_STEP multiple from the start is +8.
  assert.equal((await chooseMouthWidth(.7791,5,linear(.7731,.0007))).value,13)
  // Beyond the range (MOUTH_RANGE 40): stops at it, read already taken.
  reads.length=0
  assert.deepEqual(await chooseMouthWidth(.7,5,linear(.7731,.0007)),{value:-35,start:5,before:.7731,after:.7451,target:.7})
  assert.deepEqual(reads,[5,-35,45])
  // Already matched (rounds to the start), no target, a flat or reversed response: nothing.
  assert.equal(await chooseMouthWidth(.7733,5,linear(.7731,.0007)),null)
  assert.equal(await chooseMouthWidth(null,5,linear(.7731,.0007)),null)
  assert.equal(await chooseMouthWidth(.79,5,linear(.7731,0)),null)
  assert.equal(await chooseMouthWidth(.79,5,linear(.7731,-.0007)),null)
  // The start read failing: nothing to compare with.
  assert.equal(await chooseMouthWidth(.79,5,async v=>v===5?null:.78),null)
})

test('mouth width: the chosen value is kept only if its own read is closer to the target than the start',async()=>{
  const {chooseMouthWidth}=await import('../../src/app/match-image/mouth.js')
  // Line through the three reads says +10; the read at +10 is off the line.
  const table={5:.7731,'-35':.7451,45:.8011,15:.7700}
  assert.equal(await chooseMouthWidth(.7801,5,async v=>table[v]),null)
  table[15]=.7790
  assert.deepEqual(await chooseMouthWidth(.7801,5,async v=>table[v]),{value:15,start:5,before:.7731,after:.779,target:.7801})
})

test('the front face fit gets the photo eye opening, and the mouth width only for a posed mouth',async()=>{
  const {faceTargets}=await import('../../src/app/match-image/index.js')
  const f=face()
  const still=faceTargets({...f,blendshapes:{}})
  assert.ok(still.eyeOpen>0&&!('mouthWidth' in still))
  const smiling=faceTargets({...f,blendshapes:{mouthSmileLeft:.6,mouthSmileRight:.6}})
  assert.ok(smiling.mouthWidth>0)
})

test('smile targets use signed, roll-corrected subject sides, including mirrored retries',async()=>{
  const {faceTargets}=await import('../../src/app/match-image/index.js')
  const pt=(x,y)=>({x:-y,y:x})
  const points={33:pt(-10,4),263:pt(10,4),61:pt(-5,.5),291:pt(5,1.5),13:pt(0,.1),14:pt(0,-.1)}
  const read=(b={},p=points,retry=false)=>faceTargets({points:p,blendshapes:b,retry}).smileTarget
  assert.deepEqual(read(),{left:.14925557853149837,right:.04975185951049946,mild:true})
  assert.deepEqual(read({mouthSmileLeft:.2}),{left:.14925557853149837,right:.04975185951049946,mild:false})
  assert.deepEqual(read({},{...points,33:points[263],263:points[33],61:points[291],291:points[61]},true),read())
  assert.equal(read({},{...points,13:pt(0,.101)}),undefined)
  assert.equal(read({},{...points,61:pt(-5,.199)}),undefined)
  const boundary={...points,61:pt(-5,.2),291:pt(5,.2)}
  assert.equal(read({},boundary).right,.02)
  assert.equal(read({},{...boundary,13:pt(0,.101)}),undefined)
  assert.equal(read({},{...points,13:{...points[13],confidence:0}}),undefined)
  assert.equal(read({mouthPucker:.1}),undefined)
  assert.equal(read({mouthFrownLeft:.25}),undefined)
  assert.equal(read({},{...points,13:null}),undefined)
})

test('corner feedback corrects each side, respects sweep bounds and keeps the best valid read',async()=>{
  const {chooseLift}=await import('../../src/app/match-image/smile.js')
  const target={left:.16,right:.06,open:.3}
  const reads=[{left:.04,right:.03},{left:.14,right:.07},{left:.16,right:.06,open:.1}]
  const seen=[]
  const best=await chooseLift(target,.9,async lift=>{
    seen.push(lift)
    return {open:.3,...reads.shift()}
  })
  assert.deepEqual(seen,[[0,0],[.75,.25],[.75,.17]])
  assert.deepEqual(best.lift,[.75,.25])
  assert.equal(await chooseLift(target,.8,async()=>null),null)
  const cap=async (smile,mild)=>{const a=[]
    await chooseLift({...target,mild},smile,async v=>{a.push(v);return {left:0,right:.1,open:.3}})
    return a}
  assert.deepEqual(await cap(.75,false),[[0,0],[1,0]])
  assert.deepEqual(await cap(.751,false),[[0,0],[.75,0]])
  assert.deepEqual(await cap(0,true),[[0,0],[.5,0]])
})

test('saturated mild lift preserves side ratio, strong bilateral lift has a joint limit',async()=>{
  const {chooseLift}=await import('../../src/app/match-image/smile.js')
  async function first(left,right,mild,pull){
    const probes=[]
    await chooseLift({left,right,mild,open:.3},pull,async v=>{
      probes.push(v)
      return {left:0,right:0,open:.3}
    })
    return probes[1]
  }
  assert.deepEqual(await first(.09,.18,true,0),[.25,.5])
  assert.deepEqual(await first(.18,.09,true,0),[.5,.25])
  assert.deepEqual(await first(.18,.18,false,.94),[.62,.62])
  assert.deepEqual(await first(.18,.06,false,.94),[.75,.5])
  assert.deepEqual(await first(.18,.18,false,.75),[1,1])
})

test('per-eye guard catches cancellation and retries a smaller mild pose',async()=>{
  const {chooseLift,apertures}=await import('../../src/app/match-image/smile.js')
  const p=(x,y)=>({x,y})
  const points={33:p(0,0),133:p(2,0),159:p(1,.4),145:p(1,0),263:p(6,0),362:p(4,0),386:p(5,.6),374:p(5,0)}
  assert.deepEqual(apertures({points}),[.3,.2])
  assert.deepEqual(apertures({points,retry:true}),[.2,.3])
  const seen=[]
  const best=await chooseLift({left:.12,right:.06,mild:true,open:.25,eyes:[.3,.2]},0,async v=>{
    seen.push(v)
    return {open:.25,eyes:v[0]===.5?[.28,.22]:[.3,.2],left:.12*v[0],right:.12*v[1]}
  })
  assert.deepEqual(seen,[[0,0],[.5,.25],[.25,.13]])
  assert.deepEqual(best.lift,[.25,.13])
})

test('bounded pull alternative requires both narrow eyes and excess span, and must win',async()=>{
  const {chooseSmile}=await import('../../src/app/match-image/smile.js')
  const run=async(mouth,eyes,worse=false,altEyes=[.3,.3])=>{
    const calls=[]
    const result=await chooseSmile({open:.3,eyes:[.3,.3],mouth:.6,left:.1,right:.1},.94,async (lift,pull)=>{
      calls.push(pull)
      return pull===.94?{mouth,eyes,left:.1,right:.1,open:.27}:
        {mouth:.6,eyes:altEyes,left:worse ? .2 : .1,right:.1,open:.3}
    })
    return [result.scale,calls]
  }
  assert.deepEqual(await run(.629,[.26,.29]),[.75,[.94,.7]])
  assert.deepEqual(await run(.629,[.26,.3]),[1,[.94]])
  assert.deepEqual(await run(.627,[.26,.29]),[1,[.94]])
  assert.deepEqual(await run(.629,[.26,.29],true),[1,[.94,.7]])
  assert.deepEqual(await run(.629,[.26,.29],false,[.3,.325]),[1,[.94,.7]])
})
