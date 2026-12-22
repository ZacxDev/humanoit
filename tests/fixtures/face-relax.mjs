import {Matrix4} from 'three'

// A patch of synthetic skin with a single bump. No installed model data.
export function relaxFixture({size=15,step=.002,height=.0008}={}){
  const n=size*size,center=(n-1)/2,anchor=new Float32Array(3*n),triangles=[]
  for(let i=0;i<n;i++){
    const x=i%size,y=Math.floor(i/size),mid=(size-1)/2
    anchor.set([.042+step*(x-mid),1.56+step*(y-mid),.102+(i===center?height:0)],3*i)
    if(x&&y)triangles.push(i-size-1,i-size,i,i-size-1,i,i-1)
  }
  const head={canDetail:i=>i>=0&&i<n,mirrorVertex:i=>i,markers:()=>[]}
  const ctx={
    s:{engine:'epic',head:{}},body:{anchor,triangles,head},
    model:{head:{anchor},restPositions:anchor,rest:{headProjection:new Matrix4().elements}}
  }
  return {ctx,center}
}
