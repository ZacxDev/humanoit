// Page body (pe9.mjs / gen-run.mjs): synthetic mouth-state crops from the app's own front probe.
// arg: {specs:[{seed,state}], size, field}. Returns {rows:[{seed,state,variant,ok,error?,meta,crop(base64 u8 HWC)}]}
const c=window.humanoit
if(!window.__gen){
  if(typeof c.body.head?.enableCreator==='function')await c.body.head.enableCreator()
  c.stage.renderer.setAnimationLoop(null)
  const [{frontProbe},{faceSettings},{cameraDefaults},{mouthCrop},{sliders},{BITE_RAW}]=await Promise.all([
    import('/src/app/auto-align/fit-iris.js'),import('/src/head/catalog.js'),import('/src/app/reference-data.js'),
    import('/src/app/match-image/mouth-classifier.js'),import('/src/precision/solve/parameters.js'),import('/src/app/match-image/mouth-state.js')])
  window.__gen={frontProbe,faceSettings,cameraDefaults,mouthCrop,sliders,BITE_RAW,base:c.snapshot()}
}
const G=window.__gen
const rng=seed=>{let a=seed>>>0;return ()=>{a=(a+0x6D2B79F5)>>>0;let t=a;t=Math.imul(t^t>>>15,t|1);t^=t+Math.imul(t^t>>>7,t|61);return ((t^t>>>14)>>>0)/4294967296}}
const U=(r,lo,hi)=>lo+(hi-lo)*r(),pick=(r,l)=>l[Math.floor(r()*l.length)],q=v=>+v.toFixed(3)
const ids=[null,'lena','orion','mira','kai','noa','ari']
const tones=['#f3d3c3','#e7bbaa','#d9a68c','#c89173','#a86f52','#8a5639','#6b3f28','#4a2a1b']
const skinHex=t=>{const f=Math.max(0,Math.min(1,t))*(tones.length-1),i=Math.min(tones.length-2,Math.floor(f)),k=f-i
  const a=parseInt(tones[i].slice(1),16),b=parseInt(tones[i+1].slice(1),16)
  return '#'+[16,8,0].map(s=>Math.round(((a>>s)&255)*(1-k)+((b>>s)&255)*k).toString(16).padStart(2,'0')).join('')}
const lipColors=['#be826b','#ae6f62','#af565f','#903b48','#9a2342','#932735','#793641','#744a46']
const moods=['nocturne','daylight','sand','graphite','softbox']
const restKeys=[['squint',.5],['cheekRaise',.5],['browRaise',.5],['browInner',.4],['browDown',.4],['widen',.3],['blink',.35]]
const toothKeys=[['length',-.4,.4],['spacing',-.4,.4],['overbite',-.4,.4],['overjet',-.3,.3],['wear',0,.6],['variation',0,.6]]
function sample(seed,state){
  const r=rng(seed)
  const id=ids[seed%7]
  const head={...G.base.head,...G.faceSettings(id??'neutral',G.base.head)}
  if(!id)Object.assign(head,structuredClone(G.base.head))
  // Shape sliders: each moved with p .5 by U(lo, hi) x .4 from the identity's value.
  const values={},params=G.sliders(head)
  let h={...head,values:{...head.values}}
  if(head.anatomy)h.anatomy=Object.fromEntries(Object.entries(head.anatomy).map(([s,v])=>[s,{...v}]))
  for(const p of params){if(r()<.5){const v=q(U(r,p.lo,p.hi)*.4);values[p.key+(p.side?':'+p.side:'')]=v;p.set(h,v)}}
  const teeth={}
  if(r()<.5)for(const [k,lo,hi] of toothKeys)if(r()<.5)teeth[k]=q(U(r,lo,hi))
  h.teeth={...(head.teeth||{}),...teeth}
  const rest={smile:q(U(r,0,.9))}
  for(const [k,m] of restKeys)if(r()<.3)rest[k]=q(U(r,0,m))
  if(r()<.5)rest.lookX=q(U(r,-.3,.3))
  if(r()<.5)rest.lookY=q(U(r,-.2,.2))
  let expression={...rest},raw={},amount=null,variant=state
  if(state==='upper'){amount=q(U(r,.25,.6));expression.upperLip=amount;variant+=amount<.325?'-':amount>.475?'+':''}
  if(state==='bite'){amount=q(U(r,.35,.65));expression.upperLip=amount;raw={...G.BITE_RAW};variant+=amount<.425?'-':amount>.575?'+':''}
  if(state==='open'){amount=q(U(r,.15,.6));expression.jawOpen=amount;expression.lowerLip=q(U(r,.2,.45));variant+=amount<.225?'-':amount>.375?'+':''}
  // Round 11 (plan11.md) recipes: own random stream, so the shared draws (identity, look, camera) match v1 at a seed.
  if(arg.recipes==='v2'){
    const q2=rng(seed^0x51f15e),u=(lo,hi)=>q(U(q2,lo,hi)),p=x=>q2()<x
    const keep={...rest};delete keep.smile
    expression={...keep};raw={};amount=null
    const side=()=>{if(p(.4))raw[p(.5)?'jawLeft':'jawRight']=u(0,.5)}
    const raise=pr=>{if(p(pr)){raw.mouthUpperLipRaiseL=u(0,.7);raw.mouthUpperLipRaiseR=u(0,.7)}}
    if(state==='closed'){expression.smile=u(0,1);if(p(.3)){raw.mouthLipsPressL=u(0,.6);raw.mouthLipsPressR=u(0,.6)}variant='closed'}
    if(state==='upper'){
      expression.smile=u(0,1)
      for(;;){const ul=p(.7)?u(.2,1):0,l=p(.6)?u(0,1):0,r2=p(.6)?u(0,1):0
        if(Math.max(ul,l,r2)>=.35){if(ul)expression.upperLip=ul;if(l)raw.mouthUpperLipRaiseL=l;if(r2)raw.mouthUpperLipRaiseR=r2;break}}
      if(p(.3))raw.jawBack=u(0,1)
      variant='upper'
    }
    if(state==='bite'){
      expression.smile=u(0,.8)
      if(p(.5)){raw.mouthLowerLipRollInL=u(.4,1);raw.mouthLowerLipRollInR=u(.4,1);raw.jawBack=u(.5,1);expression.upperLip=u(.15,.65);raise(.5);variant='bite-roll'}
      else{let l,r2;do{l=u(.2,1);r2=u(.2,1)}while(Math.max(l,r2)<.7)
        raw.mouthLowerLipBiteL=l;raw.mouthLowerLipBiteR=r2;expression.upperLip=u(.35,.7);raise(.5);variant='bite-lipbite'}
      side()
    }
    if(state==='open'){
      expression.smile=u(0,1);expression.jawOpen=u(.12,.6);expression.lowerLip=u(0,.45)
      if(p(.5))expression.upperLip=u(0,.8)
      if(p(.4)){raw.mouthLowerLipDepressL=u(0,.4);raw.mouthLowerLipDepressR=u(0,.4)}
      variant='open'
    }
  }
  h.expression=expression;h.rawExpression=raw
  const lip=r()<.7?pick(r,lipColors):null,lower=lip&&r()<.5?pick(r,lipColors):lip
  const look={...G.base.look,skin:skinHex(r()),light:pick(r,moods),lightAngle:q(U(r,-70,70)),keyElevation:q(U(r,-5,60)),
    exposure:q(U(r,-.5,.5)),...(lip?{lipColor:lip,lipLowerColor:lower,lipLowerMix:lower!==lip?100:0}:{}),lipGloss:Math.round(U(r,0,100))}
  // lipGloss U(0,100) was already drawn in v1 (look above); v2 keeps it.
  const camera={...G.cameraDefaults,pivot:0,yaw:q(U(r,-15,15)),pitch:q(U(r,-12,12)),roll:q(U(r,-6,6))}
  return {state:{...G.base,head:h,look},camera,meta:{id:id??'default',values,teeth,expression,raw,amount,variant,
    look:{skin:look.skin,light:look.light,lightAngle:look.lightAngle,keyElevation:look.keyElevation,exposure:look.exposure,lipColor:look.lipColor,lipGloss:look.lipGloss},
    camera:{yaw:camera.yaw,pitch:camera.pitch,roll:camera.roll}}}
}
const size=arg.size??120,field=arg.field??2
const rows=[]
for(const {seed,state} of arg.specs){
  const s=sample(seed,state)
  const probe=G.frontProbe(c,s.state,s.camera)
  try{
    c.stage.light.setMood(s.state.look.light,s.state.look)
    // Random opaque backdrop (the cleared frame shows beside the jaw); own stream so the sample draws are unchanged.
    const rb=rng(seed^0x9e3779b9),bg=[rb(),rb(),rb()].map(v=>Math.round(20+215*v))
    c.stage.renderer.setClearColor(`rgb(${bg.join(',')})`,1)
    s.meta.bg=bg
    const r=await probe.read(probe.model)
    if(!r||r.error||!r.points){rows.push({seed,state,ok:false,error:r?.error??'no read',meta:s.meta});continue}
    const crop=G.mouthCrop(r.photo,r.points,{size,field})
    if(!crop){rows.push({seed,state,ok:false,error:'no crop',meta:s.meta});continue}
    const n=size*size,u8=new Uint8Array(3*n)
    for(let p=0;p<n;p++)for(let k=0;k<3;k++)u8[3*p+k]=Math.round(255*crop[k*n+p])
    let b='';for(let i=0;i<u8.length;i+=32768)b+=String.fromCharCode(...u8.subarray(i,i+32768))
    const P=r.points,d=(a,b)=>Math.hypot(P[a].x-P[b].x,P[a].y-P[b].y)
    if(arg.parse){
      // Shortcut check (plan11): tooth-band height from the EasyPortrait parser's teeth rows, in lip-height units.
      G.parse??=await (await import('/src/app/auto-align/detect.js')).loadMouthParser()
      const {mouthAppearance,GRID}=await import('/src/app/match-image/mouth-state.js')
      const a=mouthAppearance(r.photo,r.points,G.parse)
      s.meta.band=a?+(a.teeth.reduce((x,y)=>x+y,0)*(GRID.t1-GRID.t0)/GRID.rows).toFixed(4):null
      s.meta.teethCols=a?.teethCols??null
    }
    rows.push({seed,state,variant:s.meta.variant,ok:true,meta:{...s.meta,gap:+(d(13,14)/d(61,291)).toFixed(4),
      spanPx:+(d(61,291)*r.photo.height).toFixed(1)},crop:btoa(b)})
  }catch(e){rows.push({seed,state,ok:false,error:String(e?.message||e).slice(0,200),meta:s.meta})}
  finally{probe.dispose()}
}
return {rows}
