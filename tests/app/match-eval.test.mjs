import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,readdirSync} from 'node:fs'
import {faceRatios,eyeOpen,headAngles,lab,labDelta,skinLab,hairLab,regionClass,regionSet,regionOk,unreliable,isReliable,score,aggregate,spread,markdown,rowOf}
  from '../../scripts/qa/match-eval/measures.js'

const near=(a,b,eps=.01)=>assert.ok(Math.abs(a-b)<=eps,`${a} != ${b}`)
// 478 points at the origin, then the ones a measure reads.
function face(set){
  const points=Array.from({length:478},()=>({x:0,y:0,confidence:1}))
  for(const [i,x,y] of set)points[i]={x,y,confidence:1}
  return points
}
const base=[[33,-1,0],[263,1,0],[234,-1.5,0],[454,1.5,0],[10,0,1.2],[152,0,-1.4],[172,-1.1,-.8],[397,1.1,-.8],
  [17,0,-.9],[168,0,.2],[2,0,-.5],[129,-.3,-.4],[358,.3,-.4],[61,-.45,-.7],[291,.45,-.7],[0,0,-.6],[13,0,-.65]]

test('face ratios are distances over the outer eye span', ()=>{
  assert.deepEqual(faceRatios(face(base)),{faceWidth:1.5,faceHeight:1.3,jawWidth:1.1,chinHeight:.25,
    noseLength:.35,noseWidth:.3,mouthWidth:.45,upperLip:.025})
  assert.equal(faceRatios(null),null)
})

test('eye opening averages both lid gaps over corner spans', ()=>{
  const p=face([[33,-1,0],[133,-.4,0],[159,-.7,.1],[145,-.7,-.02],[263,1,0],[362,.4,0],[386,.7,.09],[374,.7,-.03]])
  near(eyeOpen(p),.2,1e-4)
})

test('head angles read the matrix and flip for a mirrored retry', ()=>{
  const yaw=20*Math.PI/180,m=[Math.cos(yaw),0,-Math.sin(yaw),0, 0,1,0,0, Math.sin(yaw),0,Math.cos(yaw),0, 0,0,0,1]
  assert.deepEqual(headAngles({matrix:m}),{yaw:20,roll:0})
  assert.deepEqual(headAngles({matrix:m,retry:true}),{yaw:-20,roll:0})
  assert.equal(headAngles({}),null)
})

test('sRGB to CIELAB (D65) on reference colours', ()=>{
  const w=lab([255,255,255]);near(w[0],100);near(w[1],0);near(w[2],0)
  const r=lab([255,0,0]);near(r[0],53.24);near(r[1],80.09);near(r[2],67.2)
  const g=lab([119,119,119]);near(g[0],50.03,.05)
})

test('lab delta leaves hue out for near-neutral colours', ()=>{
  assert.deepEqual(labDelta([50,20,10],[55,10,20]),{dL:5,dE:15,dC:0,dh:36.9})
  assert.equal(labDelta([30,1,1],[30,20,0]).dh,null)
  assert.equal(labDelta(null,[1,2,3]),null)
})

test('skin and hair sampling read the expected pixels', ()=>{
  const width=200,height=200,data=new Uint8ClampedArray(width*height*4)
  for(let i=0;i<width*height;i++){const v=Math.floor(i/width)<100?[40,30,20]:[200,150,120];data.set([...v,255],4*i)}
  const px={width,height,data}
  // Eyes at y=+.1, skin sites below the midline (y<0 -> bottom half, skin colour).
  const p=face([[33,-.2,.1],[263,.2,.1],[50,-.1,-.2],[280,.1,-.2],[151,0,-.15],[199,0,-.3],
    [10,0,.3],[152,0,-.35],[234,-.25,0],[454,.25,0]])
  const s=skinLab(px,p),want=lab([200,150,120])
  s.forEach((v,i)=>near(v,want[i]))
  const mask={width,height,data:Uint8Array.from({length:width*height},(_,i)=>Math.floor(i/width)<100?1:0)}
  const h=hairLab(px,mask,p),dark=lab([40,30,20])
  h.lab.forEach((v,i)=>near(v,dark[i]))
  // Masked skin pixels (hair) are excluded: all sites hidden -> too few samples.
  assert.equal(skinLab(px,p,{width,height,data:new Uint8Array(width*height).fill(1)}),null)
})

test('region class from classify output and planned steps', ()=>{
  const regions={legs:{status:'absent'}}
  assert.equal(regionClass({person:false},[]),'skip')
  assert.equal(regionClass({person:true,regions},[]),'skip')
  assert.equal(regionClass({person:true,regions,closeUp:true,face:{band:'front'}},[{}]),'face')
  assert.equal(regionClass({person:true,regions,closeUp:true,face:{band:'profile'}},[{}]),'profile')
  assert.equal(regionClass({person:true,regions,view:{angle:'Back'}},[{}]),'back')
  assert.equal(regionClass({person:true,regions:{legs:{status:'apply'}},view:{angle:'Front'}},[{}]),'full')
  assert.equal(regionClass({person:true,regions,view:{angle:'Front',upper:true}},[{}]),'upper')
})

test('region set: the body class the plan fits plus face when the face fits run',()=>{
  const none={legs:{status:'absent'}},legs={legs:{status:'apply'}}
  const front={band:'front'}
  const S=(c,st)=>regionSet({person:true,...c},st.map(region=>({region})))
  assert.deepEqual(regionSet({person:false},[{region:'body'}]),[])
  assert.deepEqual(S({regions:none},[]),[])
  assert.deepEqual(S({regions:none,closeUp:true,face:front,view:{angle:'Front',upper:true}},['body','head','face','hair']),['face','upper'])
  assert.deepEqual(S({regions:legs,closeUp:true,face:front,view:{angle:'Front'}},['body','face']),['face','full'])
  assert.deepEqual(S({regions:legs,closeUp:false,face:front,view:{angle:'Front'}},['body']),['full'])
  assert.deepEqual(S({regions:none,view:{angle:'Back'}},['body']),['back'])
  assert.deepEqual(S({regions:none,view:{angle:'Side'}},['body']),['profile'])
  assert.deepEqual(S({regions:none,closeUp:true,face:{band:'profile'}},['face','hair']),['profile'])
  // A three-quarter face still gets head, expression and hair: the face fits.
  assert.deepEqual(S({regions:none,closeUp:true,face:{band:'three-quarter'}},['head','expression','hair']),['face'])
  // A face with no face step planned is not a face fit.
  assert.deepEqual(S({regions:none,closeUp:true,face:front,view:{angle:'Front',upper:true}},['body']),['upper'])
})

test('region ok: a label is met when the set holds it and nothing contradicting it',()=>{
  const cases=[
    ['face',['face'],true],['face',['face','upper'],true],['face',['upper'],false],['face',['face','full'],false],['face',['back'],false],
    ['upper',['upper'],true],['upper',['face','upper'],true],['upper',['face'],false],['upper',['full'],false],['upper',['profile','upper'],false],
    ['full',['face','full'],true],['full',['upper'],false],['full',['profile'],false],
    ['back',['back'],true],['back',['back','face'],false],['back',[],false],
    ['profile',['profile'],true],['profile',['face'],false],['profile',['face','profile'],false],['profile',['upper'],false],
    ['skip',[],true],['skip',['face'],false],
  ]
  for(const [label,set,ok] of cases)assert.equal(regionOk(label,set),ok,label+' '+set)
})

test('a saved run re-scores its region from the planned steps (old runs from their executed steps)',()=>{
  const image={key:'k',expect:{region:'upper'},labels:[]}
  const classified={person:true,regions:{legs:{status:'absent'}},closeUp:true,face:{band:'front'},view:{angle:'Front',upper:true}}
  const row=rowOf({image,region:'face',classified,planned:['body','face'],steps:[{region:'body'}]})
  assert.deepEqual(row.score.region,{expected:'upper',got:'face+upper',ok:true,single:'face',singleOk:false})
  assert.equal(rowOf({image,region:'face',classified,steps:[{region:'body'}]}).score.region.got,'upper')
})

test('reliability flags from labels and blendshapes', ()=>{
  assert.deepEqual(unreliable(['glasses','nonsense'],{blendshapes:{mouthSmileLeft:.6,mouthRollLower:.5}}),['glasses','lipRolled','mouthPosed'])
  assert.deepEqual(unreliable([],{blendshapes:{mouthSmileLeft:.39}}),[])
  assert.equal(isReliable('eyeOpen',['glasses']),false)
  assert.equal(isReliable('faceHeight',['turned']),false)
  assert.equal(isReliable('skin',['turned']),true)
  assert.equal(isReliable('mouthWidth',['mouthPosed']),true)
  assert.equal(isReliable('upperLip',['mouthPosed']),false)
  assert.equal(isReliable('mouthWidth',['lipRolled']),false)
})

test('the raw-photo skin hue (no sclera white balance on the photo side) is summarised like the balanced one', ()=>{
  // Warm raw photo skin, neutral render: the hue error the balanced target hides.
  const photo={points:face(base),skin:[60,1,6],skinRaw:[60,14,18]}
  const s=score({photo,render:{points:face(base),skin:[60,1,6]},expected:{region:'face'},got:{region:'face'}})
  assert.deepEqual(s.skin,{dL:0,dE:0,dC:0,dh:0})
  assert.equal(s.skinRaw.dh,28.4)
  const a=aggregate([{key:'w',flags:[],score:s},{key:'beard',flags:['beard'],score:{skinRaw:{dh:5}}}])
  assert.deepEqual(a['skinRaw.dh'],{n:1,excluded:1,median:28.4,worst:[['w',28.4]]})
})

test('score, aggregate and spread over rows', ()=>{
  const photo={points:face(base),skin:[60,15,20]},bigger=face(base.map(([i,x,y])=>[i,i===454?1.8:x,y]))
  const s=score({photo,render:{points:bigger,skin:[57,15,20]},expected:{region:'face',hairLength:'long',freckles:'none'},
    got:{region:'face',hairLength:{photo:'long',style:'medium'},freckles:3}})
  assert.equal(s.faceWidth,10)     // 1.65 vs 1.5
  assert.equal(s.faceHeight,0)
  assert.deepEqual(s.skin,{dL:-3,dE:3,dC:0,dh:0})
  assert.deepEqual(s.region,{expected:'face',got:'face',ok:true,single:'face',singleOk:true})
  assert.deepEqual(s.hairLength,{expected:'long',photo:'long',style:'medium',photoOk:true,styleOk:false})
  assert.deepEqual(s.freckles,{expected:'none',count:3,ok:false})
  const rows=[{key:'a',flags:[],score:{faceWidth:10,region:{ok:true}}},{key:'b',flags:[],score:{faceWidth:-4,region:{ok:false}}},
    {key:'c',flags:['turned'],score:{faceWidth:50,region:{ok:true}}},{key:'d',flags:[],score:{faceWidth:2,region:{ok:true}}}]
  const a=aggregate(rows)
  assert.deepEqual(a.faceWidth,{n:3,excluded:1,median:4,worst:[['a',10],['b',-4],['d',2]]})
  assert.deepEqual(a.region,{ok:3,n:4})
  const b=rows.map(r=>({...r,score:{...r.score,faceWidth:r.score.faceWidth+(r.key==='b'?1.5:0)}}))
  assert.deepEqual(spread(rows,b).faceWidth,{n:4,max:1.5,median:0})
  assert.match(markdown({sha:'x',rows,summary:a,noise:null}),/\| faceWidth \| 3 \| 1 \| 4 \|/)
})

test('manifest: licence-clean, attributed, labelled', ()=>{
  const {images}=JSON.parse(readFileSync(new URL('./fixtures/match-eval-manifest.json',import.meta.url),'utf8'))
  assert.ok(images.length>=16)
  const ok=/^(Public domain|CC0|CC BY(-SA)? [0-9.]+)$/
  for(const i of images){
    assert.match(i.licence,ok,i.key)
    assert.match(i.page,/^https:\/\/commons\.wikimedia\.org\/wiki\/File:/,i.key)
    assert.match(i.download,/^https:\/\/(upload|thumb)\.wikimedia\.org\//,i.key)
    assert.ok(i.author&&i.tests,i.key)
    assert.ok(['face','upper','full','back','profile','skip'].includes(i.expect.region),i.key)
  }
  assert.equal(new Set(images.map(i=>i.key)).size,images.length)
  assert.ok(images.some(i=>i.expect.region==='skip'))
})

test('CI runs every match-eval test file (package.json test:public)', ()=>{
  const {scripts}=JSON.parse(readFileSync(new URL('../../package.json',import.meta.url),'utf8'))
  const listed=scripts['test:public'].split(/\s+/).filter(w=>/^tests\/app\/match-eval.*\.test\.mjs$/.test(w)).sort()
  const files=readdirSync(new URL('./',import.meta.url)).filter(f=>/^match-eval.*\.test\.mjs$/.test(f)).map(f=>'tests/app/'+f).sort()
  assert.deepEqual(listed,files)
  assert.deepEqual(files,['tests/app/match-eval-exp0.test.mjs','tests/app/match-eval-gate.test.mjs','tests/app/match-eval-lid-tint.test.mjs','tests/app/match-eval-pose.test.mjs','tests/app/match-eval-renderer.test.mjs','tests/app/match-eval.test.mjs'])
})
