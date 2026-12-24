// Independent check on decoded records and the actual fitted crowns.
import {Vector3,Ray,Box3,Triangle} from 'three'
import {base,topology,teeth,crowns,readRecords} from './base.mjs'

function triangle(p,ids,j){
  const point=k=>new Vector3().fromArray(p,ids[j+k]*3)
  return new Triangle(point(0),point(1),point(2))
}
const ray=new Ray(),hit=new Vector3()
function crosses(a,b){
  const v=[a.a,a.b,a.c]
  for(let i=0;i<3;i++){
    const s=v[i],t=v[(i+1)%3]
    ray.origin.copy(s)
    ray.direction.subVectors(t,s).normalize()
    if(ray.intersectTriangle(b.a,b.b,b.c,false,hit)&&s.distanceToSquared(hit)<s.distanceToSquared(t))return true
  }
  return false
}
export function check(result){
  const faces=[]
  for(let j=0;j<topology.length;j+=3){
    if(!topology.subarray(j,j+3).some(i=>[0,1,2].some(k=>base[i*3+k]!==result[i*3+k])))continue
    const pair=[base,result].map(p=>{
      const t=triangle(p,topology,j)
      return {t,box:new Box3().setFromPoints([t.a,t.b,t.c]),hit:false}
    })
    faces.push({j,pair})
  }
  const box=new Box3()
  for(const {pair} of faces)for(const f of pair)box.union(f.box)
  for(let j=0;j<crowns.length;j+=3){
    const t=triangle(teeth,crowns,j),bounds=new Box3().setFromPoints([t.a,t.b,t.c])
    if(!box.intersectsBox(bounds))continue
    for(const {pair} of faces)for(const f of pair){
      if(!f.hit&&bounds.intersectsBox(f.box)&&(crosses(t,f.t)||crosses(f.t,t)))f.hit=true
    }
  }
  const bad=new Set()
  let before=0,after=0,added=0,flips=0
  for(const {j,pair:[a,b]} of faces){
    const flip=a.t.getNormal(new Vector3()).dot(b.t.getNormal(new Vector3()))<=0
    before+=a.hit
    after+=b.hit
    flips+=flip
    added+=b.hit&&!a.hit
    if(flip||b.hit&&!a.hit)for(const i of topology.subarray(j,j+3))bad.add(i)
  }
  return {before,after,added,flips,bad}
}
if(process.argv[1]?.endsWith('/check.mjs')){
  const result=base.slice(),records=readRecords(process.argv[2])
  for(const [j,x,y,z,dx,dy,dz] of records)result.set([x+dx,y+dy,z+dz],j)
  const {before,after,added,flips}=check(result)
  console.log({records:records.length,before,after,added,flips})
  if(added||flips)process.exitCode=1
}
