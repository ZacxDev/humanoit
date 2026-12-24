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

test('mouth span measures detector corners relative to outer eyes',async()=>{
  const {mouthSpan}=await import('../../src/app/auto-align/eye-open.js')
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

test('only severe excess span offers a narrower pull and it must recover curvature and width',async()=>{
  const {fitSmile}=await import('../../src/app/match-image/smile.js')
  async function run(width,alt=.62,corner=.09,smile=.6){
    const pulls=[]
    const result=await fitSmile({mouth:.6,open:.3,left:.1,right:.1},smile,async (lift,pull)=>{
      pulls.push(pull)
      const full=pull===smile
      const h=lift[0]?(full ? .1 : corner):.02
      return {mouth:full?width:alt,open:.3,left:h,right:h}
    })
    return [result.pull,[...new Set(pulls)]]
  }
  assert.deepEqual(await run(.656),[.6,[.6]])
  assert.deepEqual(await run(.686),[.2,[.6,.2]])
  assert.deepEqual(await run(.686,.69),[.6,[.6,.2]])
  assert.deepEqual(await run(.686,.62,.02),[.6,[.6,.2]])
  assert.deepEqual(await run(.8),[.15,[.6,.15]])
  assert.deepEqual(await run(.8,.62,.09,0),[0,[0]])
})

test('lid profile has five roll-corrected gaps, upper iris clearance and local rim colour',async()=>{
  const {eyeProfile}=await import('../../src/app/match-image/eyes.js')
  const points=[],pt=(x,y)=>({x:-y/256,y:x/256,confidence:1})
  for(const [o,i,c,top,bottom,x,sign] of [[33,133,468,159,145,-75,1],[263,362,473,386,374,75,-1]]){
    points[o]=pt(x,0);points[i]=pt(x+sign*50,0)
    points[c]=pt(x+sign*25,0);points[c+1]=pt(x+sign*17,0);points[c+3]=pt(x+sign*33,0)
    for(let k=-2;k<=2;k++){
      points[top-k]=pt(x+sign*(25+k*8),10-k*k)
      points[(bottom===145?[163,144,145,153,154]:[390,373,374,380,381])[k+2]]=pt(x+sign*(25+k*8),-5)
    }
  }
  const photo={width:256,height:256,data:new Uint8Array(256*256*4).fill(150)}
  const [a,b]=eyeProfile({points,photo})
  assert.deepEqual(a.gaps.map(v=>+v.toFixed(5)),[.22,.28,.3,.28,.22])
  assert.equal(+a.clearance.toFixed(5),.04)
  assert.equal(a.rim,0)
  assert.equal(b.gaze[0],.5)
  assert.equal(eyeProfile({points,photo:{...photo,data:new Uint8Array(photo.data.length)}})[0].rim,null)
  points[159].confidence=0
  assert.equal(eyeProfile({points,photo}),null)
})

test('eye comparison rejects one-sided harm, missing rim evidence and gaze drift',async()=>{
  const {betterTint,betterShape,needsShape}=await import('../../src/app/match-image/eyes.js')
  const pair=(gap,rim,clearance=0,x=.5)=>Array.from({length:2},()=>({gaps:Array(5).fill(gap),rim,under:10,clearance,gaze:[x,0]}))
  const target=pair(.24,3),base=pair(.29,-2,.025),good=pair(.25,2)
  assert.ok(betterTint(target,base,good))
  assert.ok(!betterTint(target,base,pair(.25,null)))
  assert.ok(!betterTint(target,base,[good[0],pair(.25,-5)[1]]))
  assert.ok(needsShape(target,base,.6))
  assert.ok(!needsShape(target,base,.1))
  assert.ok(!needsShape(target,pair(.2,2),.8))
  assert.ok(betterShape(target,base,good))
  assert.ok(!betterShape(target,base,pair(.25,2,0,.56)))
  assert.ok(!betterShape(target,base,[good[0],pair(.31,2)[1]]))
})
