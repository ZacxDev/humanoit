import {resolveAsset} from '../../services/epic-paths.mjs'
import * as T from 'three'
import {reduceWeights} from '../../src/rig/reduce.js'
import {loadClip} from '../../src/motion/clip.js'
import {readFileSync as read,writeFileSync} from 'node:fs'
import {loadEpic} from '../../src/epic/index.js'
import {loadEpicPresets} from '../../src/presets/epic.js'
import {joinRig} from '../../src/rig/combined.js'
import {skinSurface,posedRig} from '../../src/studio/rig-export.js'
import {poseRaw,poses} from '../../src/rig/morphs.js'
import {exportGeometry} from '../../src/studio/bake.js'
import {follower} from '../../src/portrait/surface.js'
import {headFrame} from '../../src/head/index.js'
import {HEAD} from '../../src/head/archive.js'
import {faceSettings} from '../../src/head/catalog.js'
import {nativeProject} from '../../src/app/storage.js'
import {project,calculate} from '../../src/app/models.js'
import {neutralState} from '../../src/rig/schema.js'
import {loadPoseSkin} from '../../src/posing/skin.js'
const poseSkin=await loadPoseSkin({bytes:read(resolveAsset('public/posing/skin-v1.bin'))})
const b=await loadEpic({bytes:read(resolveAsset('public/epic/form-v1.bin')),poseSkin})
await b.enableReference()
const h=await b.enableHead({bytes:read(resolveAsset('public/head/model-v1.bin'))})
const library=await loadEpicPresets(b)
const v=new T.Vector3(),u=v.clone(),q=new T.Vector3(),a=new T.Vector4()
const results={}
const sample=(await loadClip('Idle')).sampler({rig:b})
for(const id of process.argv.slice(2).length?process.argv.slice(2):['asian']){
 const native=library.get(id)
 const obj=native?await library.load(id):b
 const doc=neutralState(native?nativeProject(native):project(id))
 if(native?.kind==='preset')await h.enableCreator()
 const m=calculate(native?{...b,evaluate:obj.evaluate}:b,doc,{coupledFace:native?.kind==='preset'})
 const assembly=joinRig(posedRig(b,m),b,m,doc.head)
 const g=new T.BufferGeometry()
 g.setAttribute('position',new T.BufferAttribute(Float32Array.from(b.baseIndex).reduce((out,i,k)=>{
   out.set(m.positions.subarray(i*3,i*3+3),k*3);return out
 },new Float32Array(b.baseIndex.length*3)),3))
 skinSurface(g,b,m)
 if(!process.env.BASIC){
   const start=performance.now()
   console.log(await reduceWeights(assembly,b,m,doc.head,{lambda:+(process.env.LAMBDA??1),fit:+(process.env.FIT??.6)}),Math.round(performance.now()-start))
 }
 assembly.skin(g,'Fitted body')
 if(process.env.ROWS)for(const k of [17041,17477,11433])console.log(k,assembly.full[k].map(([i,w])=>[assembly.bones[i].name,+w.toFixed(4)]),assembly.influences(k))
 const mesh=new T.SkinnedMesh(g)
 mesh.bind(assembly.skeleton,new T.Matrix4())
 const lookup=new Int32Array(HEAD).fill(-1)
 for(let i=0;i<b.baseIndex.length;i++)if(b.baseIndex[i]<HEAD)lookup[b.baseIndex[i]]=i
 const pose=h.previewPose(doc.head),zero=pose(new Float32Array(263))
 const rot=new T.Matrix3().setFromMatrix4(assembly.space.root)
 if(process.env.FRAMES){
   const form=mat=>[...mat.elements].map(x=>+x.toFixed(5)).slice(0,12).join(',')
   console.log(id,!!m.rest.headProjection,form(assembly.space.model),form(assembly.space.root),assembly.space.scale)
   continue
 }
 const stats=results[id]={stats:assembly.stats,results:{}}
 const trials=process.env.ALL?poses:poses.filter(x=>['eyeBlinkLeft','mouthSmileLeft','jawOpen','mouthFunnel','browInnerUp','noseSneerRight'].includes(x.name))
 const held=process.env.HELD?Array.from({length:+process.env.HELD},(_,i)=>({name:'held'+i,time:(i+.37)*45.3/+process.env.HELD})):[]
 for(const {channels,name,time} of [{channels:{},name:'neutral'},...trials,...held]){
   const raw=channels?poseRaw(h.rawControls,channels):sample(time).raw,target=pose(raw)
   assembly.expression(raw);assembly.root.updateMatrixWorld(true)
   let n=0,peak=0,max=0,index=0,sum=0,active=0,partial=0
   const world=assembly.bones.map((b,i)=>b.matrixWorld.clone().multiply(assembly.skeleton.boneInverses[i]))
   const full=new T.Vector3(),move=new T.Vector3(),point=new T.Vector3()
   let fullMax=0,fullSum=0,fullIdx=0
   const distribution=[]
   for(let i=0;i<HEAD;i++){
     const idx=lookup[i]
     if(idx<0)continue
     v.fromBufferAttribute(g.attributes.position,idx);u.copy(v)
     mesh.applyBoneTransform(idx,v);v.sub(u).multiplyScalar(1000)
     q.fromArray(target,i*3).sub(u.fromArray(zero,i*3)).applyMatrix3(rot).multiplyScalar(1000)
     if(name==='neutral'||q.length()>.1||v.length()>.1){
       full.setScalar(0)
       point.fromBufferAttribute(g.attributes.position,idx)
       for(const [k,w] of assembly.full[i])full.addScaledVector(move.copy(point).applyMatrix4(world[k]).sub(point),1000*w)
       const fullErr=full.distanceTo(q);fullSum+=fullErr**2
       if(fullErr>fullMax){fullMax=fullErr;fullIdx=i}
       const err=v.distanceTo(q);sum+=err**2;n++
       peak=Math.max(peak,q.length());distribution.push(err)
       if(err>max){index=i;max=err}
     }
   }
   const rms=Math.sqrt(sum/Math.max(n,1)),p95=distribution.sort((a,b)=>a-b)[Math.floor(n*.95)]??0
   stats.results[name]={n,peak,rms,p95,max,index,fullRms:Math.sqrt(fullSum/Math.max(1,n)),fullMax,fullIdx}
 }
 console.log(id,assembly.stats,Object.entries(stats.results).sort(([,a],[,b])=>b.rms-a.rms).slice(0,3).map(([k,t])=>[k,...[t.rms,t.max,t.fullRms,t.fullMax].map(x=>+x.toFixed(4)),t.index]))
}
writeFileSync('output/rig/'+(process.env.TAG||'skin')+'.json',JSON.stringify(results,null,2))
