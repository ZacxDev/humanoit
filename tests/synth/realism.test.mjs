import {test} from 'node:test'
import assert from 'node:assert/strict'
import {srgbEncode,srgbDecode,filmic,displayLightness,sceneValueForLightness,targetSkinLightness,meterExposure,
  tonePixel,toneImage,lightness,skinStats,vignette,gaussianBlur,sensorNoise,halfTable} from '../../scripts/synth/tone.js'
import {sampleRealism,envIndex,handAngles,rng,lightModes} from '../../scripts/synth/sample.js'
import {selectHdris,hashName} from '../../scripts/synth/hdri-select.js'
import {visibility} from '../../scripts/synth/project.js'

const near=(a,b,eps,msg)=>assert.ok(Math.abs(a-b)<=eps,`${msg}: ${a} != ${b} (+-${eps})`)

test('sRGB transfer: literal points and round trip',()=>{
  near(srgbEncode(0),0,0,'0')
  near(srgbEncode(1),1,1e-12,'1')
  near(srgbEncode(.18),.46135,1e-4,'mid grey')
  near(srgbDecode(.5),.21404,1e-4,'0.5 code value')
  for(const v of [0,.001,.01,.2,.7,1])near(srgbDecode(srgbEncode(v)),v,1e-9,'round trip '+v)
})

test('filmic curve: literal values, monotonic, bounded, no hard clip at 1',()=>{
  near(filmic(0),0,0,'black')
  near(filmic(1),.67330,1e-4,'f(1)')
  near(filmic(.18),.14012,1e-4,'f(0.18)')
  assert.equal(filmic(-1),0)
  assert.equal(filmic(1e6),1)
  let prev=-1
  for(let x=0;x<16;x+=.01){const y=filmic(x);assert.ok(y>=prev,`monotonic at ${x}`);prev=y}
  // Highlights roll off: 2x the light is still distinguishable from 1x.
  assert.ok(filmic(4)-filmic(2)>.04,'shoulder still separates 2 and 4')
  assert.ok(filmic(4)<.97,'4x scene white is not clipped')
})

test('metering: target L* is affine in skin L*, and the tone inverse hits it',()=>{
  near(targetSkinLightness(87),75.85,1e-9,'fair')
  near(targetSkinLightness(20),39,1e-9,'deep')
  for(const L of [30,50,76])near(displayLightness(sceneValueForLightness(L)),L,1e-6,'inverse at L*='+L)
  // A face rendered twice as bright needs half the exposure; +1 EV doubles it.
  const e=meterExposure(.2,60),e2=meterExposure(.4,60),e3=meterExposure(.2,60,{ev:1})
  near(e2,e/2,1e-9,'brighter render')
  near(e3,2*e,1e-9,'EV offset')
  assert.ok(meterExposure(.2,30)<meterExposure(.2,80),'deep skin is metered darker than fair skin')
  // Metered grey face lands on its target through the real pixel path.
  const faceY=.05,ex=meterExposure(faceY,87),px=tonePixel(faceY,faceY,faceY,ex)
  near(lightness(...px),75.85,.6,'face lands on target')
})

test('tone image: exposure, white balance and saturation',()=>{
  const lin=new Float32Array([.18,.18,.18,1, .1,.2,.3,1])
  const out=toneImage(lin,2,1,{exposure:1})
  assert.deepEqual([...out.slice(0,4)],[...tonePixel(.18,.18,.18,1),255])
  assert.equal(out[0],out[1]);assert.equal(out[1],out[2])
  const warm=tonePixel(.18,.18,.18,1,[1.2,1,.8])
  assert.ok(warm[0]>warm[1]&&warm[1]>warm[2],'warm balance orders R > G > B')
  const grey=tonePixel(.1,.2,.3,1,[1,1,1],0)
  assert.ok(grey[0]===grey[1]&&grey[1]===grey[2],'saturation 0 is grey')
})

test('lightness and the skin measure: literal L* and clipped share',()=>{
  near(lightness(255,255,255),100,1e-6,'white')
  near(lightness(0,0,0),0,1e-9,'black')
  near(lightness(119,119,119),50.03,.02,'sRGB 119')
  const rgba=new Uint8ClampedArray([255,255,255,255, 251,200,190,255, 128,100,90,255, 10,10,10,255])
  const s=skinStats(rgba,4,[[0,0],[1,0],[2,0]])
  assert.equal(s.n,3)
  near(s.clippedShare,.6667,1e-4,'two of three pixels have a channel >= 250')
  assert.equal(s.clipped,true)
  near(s.L,lightness(251,200,190),.01,'median L*')
  const t=skinStats(rgba,4,[[2,0],[3,0],[2,0]])
  assert.equal(t.clippedShare,0);assert.equal(t.clipped,false)
  assert.equal(skinStats(rgba,4,[]).L,null)
  // Boundary: a channel of exactly 250 is clipped, 249 is not.
  assert.equal(skinStats(Uint8ClampedArray.of(250,0,0,255),1,[[0,0]]).clippedShare,1)
  assert.equal(skinStats(Uint8ClampedArray.of(249,249,249,255),1,[[0,0]]).clippedShare,0)
})

test('write-time augmentation never moves a point',()=>{
  const w=21,h=15,img=()=>{const a=new Float32Array(4*w*h);const k=4*(7*w+13);a[k]=a[k+1]=a[k+2]=1;return a}
  const centroid=a=>{let s=0,x=0,y=0;for(let j=0;j<h;j++)for(let i=0;i<w;i++){const v=a[4*(j*w+i)];s+=v;x+=v*i;y+=v*j}return [x/s,y/s,s]}
  for(const sigma of [.4,1.1]){
    const b=gaussianBlur(img(),w,h,sigma),[cx,cy,s]=centroid(b)
    near(cx,13,1e-6,'blur centroid x, sigma '+sigma);near(cy,7,1e-6,'blur centroid y, sigma '+sigma);near(s,1,1e-5,'blur keeps energy')
    assert.ok(b[4*(7*w+13)]<1,'blur spreads the point')
  }
  // Vignette: unit gain at the centre, symmetric, darker at the corners.
  const v=new Float32Array(4*w*h).fill(1);vignette(v,w,h,.3)
  const at=(x,y)=>v[4*(y*w+x)]
  near(at(10,7),1,2e-3,'centre gain')
  near(at(0,0),at(w-1,h-1),1e-6,'opposite corners equal')
  near(at(0,0),at(w-1,0),1e-6,'mirror corners equal')
  assert.ok(at(0,0)<.8,'corner darkened')
  // Noise: zero parameters change nothing; with noise the mean holds.
  const flat=()=>new Float32Array(4*64*64).fill(.2)
  const z=flat();sensorNoise(z,64,64,{exposure:1},rng(1));assert.ok(z.every((x,i)=>x===flat()[i]),'no noise parameters, no change')
  const n=flat();sensorNoise(n,64,64,{exposure:1,shot:.01,read:.002,luma:.5},rng(2))
  let m=0,sd=0
  for(let i=0;i<64*64;i++)m+=n[4*i]
  m/=64*64
  for(let i=0;i<64*64;i++)sd+=(n[4*i]-m)**2
  sd=Math.sqrt(sd/(64*64))
  near(m,.2,.004,'noise mean');near(sd,Math.sqrt(.01*.2+.002**2),.006,'noise sd = sqrt(shot*s + read^2)')
  // Noise is added in exposed units and divided back: at exposure 4 the
  // stored image keeps its level and the sd scales by 1/4.
  const e=flat();sensorNoise(e,64,64,{exposure:4,shot:.01,read:0,luma:0},rng(3))
  let me=0,se=0
  for(let i=0;i<64*64;i++)me+=e[4*i]
  me/=64*64
  for(let i=0;i<64*64;i++)se+=(e[4*i]-me)**2
  se=Math.sqrt(se/(64*64))
  near(me,.2,.003,'noise mean at exposure 4');near(se,Math.sqrt(.01*.8)/4,.003,'noise sd at exposure 4')
  // Read noise alone: sd equals the read parameter, whatever the signal.
  const rd=flat();sensorNoise(rd,64,64,{exposure:1,shot:0,read:.01,luma:0},rng(4))
  let sr=0
  for(let i=0;i<64*64;i++)sr+=(rd[4*i]-.2)**2
  near(Math.sqrt(sr/(64*64)),.01,.001,'read-noise sd')
})

test('half-float table: literal encodings',()=>{
  const t=halfTable()
  assert.equal(t[0x3c00],1);assert.equal(t[0xc000],-2);assert.equal(t[0x7bff],65504)
  assert.equal(t[0x0001],2**-24);assert.equal(t[0x3555],.333251953125);assert.equal(t[0x7c00],Infinity)
})

test('realism draws: deterministic, in range, own stream',()=>{
  const a=sampleRealism(42,{envs:300,gestures:10}),b=sampleRealism(42,{envs:300,gestures:10})
  assert.deepEqual(a,b)
  assert.notDeepEqual(a,sampleRealism(43,{envs:300,gestures:10}))
  const counts={hand:0,rig:0,mixed:0,env:0}
  for(let s=1;s<=4000;s++){
    const r=sampleRealism(s,{envs:300,gestures:10})
    assert.ok(r.env.index>=0&&r.env.index<300)
    assert.ok(r.ev>=-1&&r.ev<=1)
    assert.ok(r.camera.jpeg>=50&&r.camera.jpeg<=95)
    assert.ok(lightModes.includes(r.light.mode))
    counts[r.light.mode]++
    if(r.hand){counts.hand++;assert.ok(r.hand.gesture>=0&&r.hand.gesture<10);assert.equal(r.hand.jitter.length,10)}
  }
  near(counts.hand/4000,.1,.02,'hand share')
  for(const m of lightModes)near(counts[m]/4000,1/3,.04,'light mode share '+m)
  assert.equal(sampleRealism(7,{envs:300,gestures:0}).hand,null)
})

test('environment index: shared within a block, spread across blocks',()=>{
  for(let s=800;s<808;s++)assert.equal(envIndex(s,365),envIndex(800,365))
  assert.notEqual(envIndex(808,365),envIndex(800,365))
  const seen=new Set()
  for(let b=0;b<20000;b++)seen.add(envIndex(8*b,365))
  assert.equal(seen.size,365,'every HDRI is used')
})

test('hand angles: base plus jitter, on the gesture side, clamped',()=>{
  const keys=[['clavicle',1],['upperarm',0],['lowerarm',2]],limits=[[-20,20],[-80,80],[-145,-20]]
  const g={side:'l',x:[-19,10,-100]}
  assert.deepEqual(handAngles(g,keys,limits,[5,-3,-60]),{clavicle_l:[0,-14,0],upperarm_l:[7,0,0],lowerarm_l:[0,0,-145]})
  assert.deepEqual(handAngles({...g,side:'r'},keys,limits,[-5]),{clavicle_r:[0,-20,0],upperarm_r:[10,0,0],lowerarm_r:[0,0,-100]})
})

test('HDRI selection: quotas, no pure skies, disjoint deterministic split',()=>{
  const assets={}
  const cats=['indoor','urban','nature','studio']
  for(let i=0;i<400;i++)assets['a'+i]={categories:[cats[i%4],...(i%7===0?['pure skies']:[])]}
  const q=[['studio',10],['indoor',20],['urban',5],['nature',30]]
  const sel=selectHdris(assets,{quota:q})
  assert.equal(sel.length,65)
  assert.ok(sel.every(s=>!assets[s.id].categories.includes('pure skies')))
  for(const [c,n] of q)assert.equal(sel.filter(s=>assets[s.id].categories[0]===c).length,n,'quota '+c)
  assert.equal(new Set(sel.map(s=>s.id)).size,sel.length)
  for(const s of sel)assert.equal(s.split,hashName(s.id)%10===0?'heldout':'train')
  assert.deepEqual(sel,selectHdris(assets,{quota:q}))
  assert.equal(hashName('abc'),0x1a47e90b)
})

test('visibility: a nearer occluder (a raised hand) hides labels behind it',()=>{
  // 10x10 depth image: a face plane at buffer depth .6 everywhere, with a
  // hand (buffer depth .3, nearer) over columns 0-4.
  const W=10,H=10,face=.6,hand=.3,near=1,far=3
  const viewDepth=b=>{const n=2*b-1;return 2*near*far/(far+near-n*(far-near))}
  const depth=(x,y)=>x<5?hand:face
  const w=viewDepth(face)
  // Labels on the face plane at x = 2.5 (under the hand), 5.5 (beside its
  // edge) and 8.5 (clear), all at the face's depth.
  const labels=Float64Array.from([2.5,4.5,0,w, 5.5,4.5,0,w, 8.5,4.5,0,w])
  assert.deepEqual([...visibility(labels,depth,W,H,near,far)],[0,2,2])
  // The same labels with no hand: all visible.
  assert.deepEqual([...visibility(labels,()=>face,W,H,near,far)],[2,2,2])
})
