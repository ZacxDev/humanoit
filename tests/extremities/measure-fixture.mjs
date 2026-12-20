import {Quaternion,Vector3} from 'three'
import {topology} from '../../src/math/mesh.js'
import {fingers,toes} from '../../src/extremities/controls.js'

// Rectangular tapered sections on a bent chain. The two sample planes fall
// between rings, with different orientations and no vertices on either plane.
export function extremityFixture(){
  const jointNames=[],restJoints=[],restRotations=[],restPositions=[],jointIds=[],triangles=[]
  const turn=angle=>new Quaternion().setFromAxisAngle(new Vector3(0,1,0),angle)
  const orientation=new Quaternion().setFromAxisAngle(new Vector3(2,1,3).normalize(),.81)
  for(const sign of [1,-1]){
    const suffix=sign===1?'_l':'_r'
    function bone(name,p,q=orientation){
      jointNames.push(name+suffix)
      restJoints.push(...p.toArray())
      restRotations.push(...q.toArray())
      return jointNames.length-1
    }
    bone('hand',new Vector3(sign*.4,1,0))
    bone('foot',new Vector3(sign*.1,.07,0))
    bone('ball',new Vector3(sign*.1,.07,.05))
    for(const id of [...fingers,...toes]){
      const hand=fingers.includes(id),long=hand&&id!=='thumb'
      const origin=new Vector3(sign*(hand?.5:.12),hand?1:.06,.1)
      const at=(x,angle,y=0,z=0)=>new Vector3(x,y,z).multiplyScalar(.001*sign)
        .applyQuaternion(turn(angle)).applyQuaternion(orientation).add(origin)
      if(long)bone(id+'_01',at(-34,-.29))
      const owner=bone(id+(hand?'_02':'_01'),origin,orientation.clone().multiply(turn(.29)))
      bone(id+(hand?'_03':'_02'),at(24,.29),orientation.clone().multiply(turn(.29)))
      const pip=sign===1?18:16,shaft=sign===1?15:16
      const rings=[[-4,0,pip-2],[4,0,pip+2],[9,.29,shaft-1],[15,.29,shaft+1],[44,.29,10]]
      for(const [i,[x,a,w]] of rings.entries()){
        const first=jointIds.length
        for(const [y,z] of [[-3,-1],[3,-1],[3,1],[-3,1]]){
          const k=jointIds.length,next=first+(k-first+1)%4
          jointIds.push(owner)
          restPositions.push(...at(x,a,y,z*w/2).toArray())
          if(i)triangles.push(k-4,k,next-4,next-4,k,next)
        }
      }
    }
  }
  const offsets=Array.from({length:jointIds.length+1},(_,i)=>i)
  const b={jointNames,anchor:restPositions,offsets,weights:jointIds.map(()=>1),jointIds,topology:topology(jointIds.length,triangles)}
  return {b,m:{restPositions,restJoints,restRotations,positions:restPositions.slice()}}
}
