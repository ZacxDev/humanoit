import {resolveAsset} from '../../services/epic-paths.mjs'
import {readFileSync as read} from 'node:fs'
import * as T from 'three'
import {loadEpic} from '../../src/epic/index.js'
import {loadEpicPresets} from '../../src/presets/epic.js'
import {joinRig} from '../../src/rig/combined.js'
import {posedRig} from '../../src/studio/rig-export.js'
import {facialTransfer} from '../../src/rig/transfer.js'
import {multiWeightLayout} from '../../src/rig/multi.js'
import {loadClip} from '../../src/motion/clip.js'
import {animateIdentity} from '../../src/motion/frame.js'
import {setBodyPose} from '../../src/rig/animation.js'
import {follower} from '../../src/portrait/surface.js'
import {HEAD,LEFT,RIGHT,LIDS,LASH} from '../../src/head/archive.js'
import {nativeProject} from '../../src/app/storage.js'
import {project,calculate} from '../../src/app/models.js'
import {neutralState} from '../../src/rig/schema.js'
import {loadPoseSkin} from '../../src/posing/skin.js'
const poseSkin=await loadPoseSkin({bytes:read(resolveAsset('public/posing/skin-v1.bin'))})
const b=await loadEpic({bytes:read(resolveAsset('public/epic/form-v1.bin')),poseSkin})
await b.enableReference()
const h=await b.enableHead({bytes:read(resolveAsset('public/head/model-v1.bin'))})
const library=await loadEpicPresets(b)
const clip=await loadClip('Idle')
const sample=clip.sampler({rig:b})
for(const id of process.argv.slice(2).length?process.argv.slice(2):['asian']){
 const native=library.get(id)
 const obj=native?await library.load(id):b
 const state=neutralState(native?nativeProject(native):project(id))
 if(native?.kind==='preset')await h.enableCreator()
 const m=calculate(native?{...b,evaluate:obj.evaluate}:b,state,{coupledFace:native?.kind==='preset'})
 const rig=joinRig(posedRig(b,m),b,m,state.head)
 rig.multi=multiWeightLayout(rig,b,m)
 const transfer=facialTransfer(rig,b,m,state.head)
 const pose=animateIdentity(b,m,state,clip,{captureLocal:true})
 const p=new T.Vector3(),ref=p.clone(),point=p.clone(),w=p.clone(),target=p.clone()
 const group=new T.Group(),align=follower(b.anchor,group)
 const rows=Array.from({length:LIDS+LASH},(_,i)=>rig.multi.face(i))
 for(const t of [0,.8,1.6,2.66667,3.2,5,13,30,42]){
   const current=pose.pose(t,true)
   align(current.positions,current.head.anchor)
   const work=[]
   for(const fit of [null,transfer]){
      setBodyPose(rig,b,current)
      rig.expression(sample(t).raw,fit)
      rig.root.updateMatrixWorld(true)
      const mat=rig.bones.map((bone,i)=>bone.matrixWorld.clone().multiply(rig.skeleton.boneInverses[i]))
      function compare(start,end,key){
        let sum=0,max=0,idx=-1
        for(let i=start;i<end;i++){
          if(!key){point.fromArray(m.positions,3*i);target.fromArray(current.positions,3*i)}
          else{
            point.fromArray(m.head[key],3*(i-start)).applyMatrix4(rig.space.model)
            target.fromArray(current.head[key],3*(i-start)).applyMatrix4(group.matrix)
          }
          p.setScalar(0)
          for(const [k,value] of rows[i])p.addScaledVector(w.copy(point).applyMatrix4(mat[k]),value)
          const err=p.distanceTo(target)*1000
          if(max<err){max=err;idx=i}
          sum+=err*err
        }
        return [Math.sqrt(sum/(end-start)),max,idx].map((x,j)=>j===2?x:+x.toFixed(4))
      }
      work.push([...compare(0,HEAD),...compare(HEAD,LEFT,'teeth').slice(0,2),
        compare(LEFT,RIGHT,'eyeLeft')[1],compare(RIGHT,LIDS,'eyeRight')[1],compare(LIDS,LIDS+LASH,'lashes')[1]])
   }
   console.log(id,t,work[0].join(' '),'=>',work[1].join(' '))
 }
}
