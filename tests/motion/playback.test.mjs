import test from 'node:test'
import assert from 'node:assert/strict'
import {read,rig} from '../../scripts/qa/shape.mjs'
import {clips,loadClip as clip} from '../../src/motion/clip.js'
import {animateIdentity} from '../../src/motion/frame.js'
import {calculate,project} from '../../src/app/models.js'
import {normalizeProject} from '../../src/app/storage.js'
import {loadEpicPresets} from '../../src/presets/epic.js'
import {stateFor} from '../../src/app/runtime.js'
function max(a,b){
 let value=0
 assert.equal(a.length,b.length)
 for(let i=0;i<a.length;i++)value=Math.max(value,Math.abs(a[i]-b[i]))
 return value
}
test('Built-in tracks sample independently on the loaded rig',async()=>{
 const body=await rig()
 await body.enableHead({bytes:await read('public/head/model-v1.bin')})
 assert.equal(Object.keys(clips).length,1)
 let count=0
 for(const id of Object.keys(clips)){
   const item=await clip(id)
   const a=item.sampler({rig:body}),b=item.sampler({rig:body})
   const x=a(item.length*.51)
   const raw=x.raw.slice()
   b(item.length)
   assert.deepEqual(raw,x.raw)
   assert.ok(x.raw.every(v=>v>=0&&v<=1))
   assert.ok(x.raw.some(v=>v>.0001))
   if(!item.body){assert.ok(id.endsWith('Pose'));continue}
   count++
   for(let i=0;i<342;i++)assert.ok(Math.abs(1-Math.hypot(...x.rotations.subarray(4*i,4*i+4)))<2.e-7)
   assert.ok(x.translations.every(Number.isFinite))
   assert.deepEqual(a(0),b(-.001))
   assert.deepEqual(a(item.length),b(item.length+.001))
 }
 assert.equal(count,1)
})
test('Built-in tracks reject unknown names and invalid clocks',async()=>{
 await assert.rejects(clip('arbitrary'),/Unknown/)
 const idle=await clip('Idle')
 assert.equal(idle.body.fps,30);assert.equal(idle.face.fps,60)
 assert.throws(()=>idle.sampler({rig:{jointNames:[]}})(NaN),/Invalid/)
})
test('Keeping a pose reconstructs the animated surface, undo source and authored measurement pins remain intact',async()=>{
 const b=await rig()
 await b.enableHead({bytes:await read('public/head/model-v1.bin')})
 const lib=await loadEpicPresets(b)
 for(const key of ['asian','neutral']){
    const s=stateFor(key,'epic',lib),source=b,id='Idle'
    const ref=calculate(source,s),orig=ref.positions.slice()
    const item=await clip(id),p=animateIdentity(b,ref,s,item)
    p.pose(.79*item.length)
    const m=p.pose(.387*item.length)
    assert.ok(max(m.positions,orig)>.001)
    assert.deepEqual(ref.positions,orig)
    const saved=structuredClone(s);p.apply(saved)
    assert.deepEqual(saved.targets,s.targets)
    const reopened=normalizeProject(JSON.parse(JSON.stringify(saved)),lib)
    const copy=calculate(source,reopened)
    assert.ok(max(copy.positions,m.positions)<.000005,key+' differences in mm '+1000*max(copy.positions,m.positions))
    assert.ok(max(copy.joints,m.joints)<.000005)
    assert.ok(max(copy.head.raw,m.head.raw)<.00001)
 }
})
test('Coupled expressions retain every face, dental and eye vertex after Keep and project reopen',async()=>{
 const b=await rig()
 const head=await b.enableHead({bytes:await read('public/head/model-v1.bin')})
 await head.enableCreator()
 const lib=await loadEpicPresets(b)
 for(const [key,edit] of [['asian'],['asian','scale'],['asian','rotate'],['neutral']]){
   const s=project(key),id='Idle'
   const base=lib.fromFrame(calculate(b,s))
   const donor=lib.fromFrame(calculate(b,{...project('neutral'),targets:{0:183}}))
   const source={...b,evaluate:lib.blend(base,[{file:donor,weight:.3}],{region:'Whole'}).evaluate}
   if(edit==='scale'){s.head.scale=1.07;s.head.detailScale=.6}
   if(edit==='rotate')s.angles={head:[8,0,-7]}
   const ref=calculate(source,s,{coupledFace:true})
   assert.equal(ref.head.coupled,true)
   const item=await clip(id),p=animateIdentity(b,ref,s,item)
   p.pose(.79*item.length)
   const m=p.pose(.387*item.length,true)
   const saved=structuredClone(s);p.apply(saved)
   const reopened=normalizeProject(JSON.parse(JSON.stringify(saved)),lib)
   const copy=calculate(source,reopened,{coupledFace:true})
   for(const part of ['positions','teeth','eyeLeft','eyeRight','lashes']){
     const a=part==='positions'?copy:copy.head,c=part==='positions'?m:m.head
     const mm=1000*max(a[part],c[part])
     assert.ok(mm<.005,key+' '+part+' differences in mm '+mm)
   }
 }
})
test('Loading malformed saved camera, pose and layer metadata cannot silently drive the rig',()=>{
 const s=project()
 assert.equal(normalizeProject({...s,viewpoint:{target:[0,0,0],position:[0,0,0]}}).viewpoint,undefined)
 assert.throws(()=>normalizeProject({...s,poseOffsets:{head:[0,0,0,-2,0,0]}}),/pose/)
 assert.throws(()=>normalizeProject({...s,layers:[{pins:{34:-1}}]}),/pins/)
})
