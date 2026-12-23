// Keep the expensive intersection diagnostic out of production probes.
import {BufferGeometry,Float32BufferAttribute,Matrix4,Plane} from 'three'
import {MeshBVH} from 'three-mesh-bvh'
import {renderMasks as rasterize} from '../../../src/app/auto-align/mouth-masks.js'
export {classifyCrowns,measureMasks,UPPER,LOWER,LIP} from '../../../src/app/auto-align/mouth-masks.js'

function crosses(lips,teeth){
  if(!lips.length||!teeth.length)return false
  function tree(points){
    const g=new BufferGeometry()
    g.setAttribute('position',new Float32BufferAttribute(points,3))
    return new MeshBVH(g)
  }
  const plane=new Plane()
  function straddles(t,other){
    t.getPlane(plane)
    const a=plane.distanceToPoint(other.a),b=plane.distanceToPoint(other.b),c=plane.distanceToPoint(other.c)
    // Metres. Ignore float roundoff and mere tangency.
    return Math.min(a,b,c)<-1e-7&&Math.max(a,b,c)>1e-7
  }
  return tree(lips).bvhcast(tree(teeth),new Matrix4(),{
    intersectsTriangles:(a,b)=>straddles(a,b)&&straddles(b,a)&&a.intersectsTriangle(b)
  })
}

export const renderMasks=options=>rasterize(options,crosses)
