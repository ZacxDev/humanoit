import {test} from 'node:test'
import assert from 'node:assert/strict'
import {BufferAttribute,BufferGeometry,Quaternion,Vector3} from 'three'
import {animeAttachment} from '../../src/portrait/anime.js'
import {neckSurface,openRing} from '../../src/portrait/anime-neck.js'
import {normals} from '../../src/math/mesh.js'

// Closed synthetic tube with a cap on each end. The material coordinates
// remain fixed while the body and head move in character space.
function tube(){
  const t=[],p=[0,1.26,0],anchor=p.slice(),count=48
  for(const [i,[h,y,r]] of [[1.4,1.33,.082],[1.44,1.386,.052],[1.48,1.435,.04],[1.53,1.49,.05]].entries()){
    for(let k=0;k<count;k++){
      const a=2*Math.PI*k/count,x=r*Math.sin(a),z=r*Math.cos(a)
      p.push(x,y,z+.016);anchor.push(x,h,z)
      const j=i*count+1,u=k+j,v=(k+1)%count+j
      if(!i)t.push(0,v,u)
      if(i<3)t.push(u,v,u+count,v,v+count,u+count)
      else t.push(u,v,4*count+1)
    }
  }
  p.push(0,1.685,.02);anchor.push(0,1.7,0)
  const positions=Float32Array.from(p),triangles=Uint32Array.from(t)
  const joints=Float32Array.of(0,1.389,.015,0,1.439,.017,0,1.499,.024)
  const rotations=Float32Array.of(0,0,0,1,0,0,0,1,0,0,0,1)
  const model={positions,restPositions:positions,restJoints:joints,joints,rotations,
    restRotations:rotations.slice(),head:{raw:[0]},normals:normals(positions,triangles)}
  const body={triangles,anchor,vertexCount:p.length/3,head:{rawControls:['jawOpen']},
    jointNames:['neck_01','neck_02','head']}
  return {body,model}
}

test('a surface cut retains intact triangles and rejects an ambiguous opening',()=>{
  const tetra=[0,1,2,0,3,1,0,2,3,1,3,2]
  const cut=openRing(tetra,[1,0,0,0])
  assert.deepEqual(cut.ring,[1,2,3])
  assert.deepEqual(Array.from(cut.triangles),[1,3,2])
  assert.throws(()=>openRing(tetra,[]),/closed/)
  assert.throws(()=>openRing([...tetra,...tetra.map(i=>i+4)],[1,0,0,0,1,0,0,0]),/closed/)
})

test('filtered preview reuses live attributes and tracks changing toe and UV layouts',()=>{
  const display=neckSurface(),source=new BufferGeometry()
  const index=[0,1,2,3,4,5,2,5,6]
  const neck={group:{visible:true},triangles:Uint32Array.of(0,1,2),removed:[0,0,0,1]}
  source.setAttribute('position',new BufferAttribute(new Float32Array(21),3))
  source.setIndex(index)
  const native=display.update(source,neck)
  assert.equal(native.attributes.position,source.attributes.position)
  assert.equal(native.index.array,neck.triangles)
  const uv=source.clone()
  uv.userData.toWelded=Uint32Array.of(2,1,0,3,0,1,0)
  uv.setDrawRange(0,6)
  const preview=display.update(uv,neck)
  assert.deepEqual(Array.from(preview.index.array),[0,1,2])
  assert.equal(display.update(uv,neck),preview)
  uv.userData.contactLayout={}
  uv.setDrawRange(0,9)
  assert.deepEqual(Array.from(display.update(uv,neck).index.array),[0,1,2,2,5,6])
  neck.group.visible=false
  assert.equal(display.update(uv,neck),uv)
  assert.deepEqual(Array.from(source.index.array),index)
  display.dispose();source.dispose();uv.dispose()
})

function rim(p,t,n,matrix){
  const edges=new Set(),size=p.length/3
  for(let i=0;i<t.length;i++){
    const a=t[i],b=t[i%3===2?i-2:i+1]
    assert.notEqual(a,b)
    if(!edges.delete(b*size+a)){
      assert.ok(!edges.has(a*size+b))
      edges.add(a*size+b)
    }
  }
  const at=id=>({
    point:new Vector3().fromArray(p,3*id).applyMatrix4(matrix),
    normal:new Vector3().fromArray(n,3*id).transformDirection(matrix)
  })
  return Array.from(edges,key=>[at(Math.floor(key/size)),at(key%size)])
}

test('the moving head and the fitted base share every neck edge and its shading normal',()=>{
  const {body,model:m}=tube(),source=m.positions.slice(),index=body.triangles.slice()
  const rig=animeAttachment(body)
  const mesh=name=>rig.group.getObjectByName(name)
  const jaw=mesh('Anime face'),bridge=mesh('Anime neck')
  const boundary=({geometry:g,matrixWorld:w})=>rim(g.attributes.position.array,g.index.array,g.attributes.normal.array,w)
  const native=body.triangles.length
  for(const [open,turn] of [[0,0],[.5,.63],[1,-.45],[0,0]]){
    new Quaternion().setFromAxisAngle(new Vector3(0,1,0),turn).toArray(m.rotations,8)
    m.head.raw[0]=open
    rig.update(m,{skin:'#facbad'})
    const displayed=rig.surface(m)
    rig.group.updateMatrixWorld(true)
    const lower=rim(m.positions,displayed.triangles,m.normals,rig.group.matrixWorld.clone().identity())
    const ends=[...lower,...boundary(jaw)],seam=boundary(bridge)
    assert.ok(displayed.triangles.length<native)
    assert.equal(lower.length,48)
    assert.equal(ends.length,seam.length)
    assert.ok(bridge.geometry.attributes.position.array.every(Number.isFinite))
    for(const [a,b] of ends){
      const opposite=seam.find(([x,y])=>a.point.distanceTo(y.point)<1e-6&&b.point.distanceTo(x.point)<1e-6)
      assert.ok(opposite)
      assert.ok(a.normal.dot(opposite[1].normal)>.99999)
    }
  }
  assert.deepEqual(m.positions,source)
  assert.deepEqual(body.triangles,index)
  rig.dispose()
})

test('uneven collar spacing is softened without rotating normals away from the moving surface',()=>{
  const {body,model}=tube()
  for(let i=1;i<model.positions.length;i+=3)
    model.positions[i]+=.002*Math.sin(2*Math.PI*11*(i-4)/(3*48))
  model.normals=normals(model.positions,body.triangles)
  const rig=animeAttachment(body)
  const g=rig.group.getObjectByName('Anime neck').geometry
  const w=g.attributes.neck.array,n=g.attributes.normal.array
  const start=w.findIndex(x=>x>0),end=w.findIndex(x=>x>w[start])
  const roughness=a=>{
    let sum=0
    for(let i=start*3;i<end*3;i++){
      const before=i-3<start*3?i-3+(end-start)*3:i-3
      const after=i+3>=end*3?i+3-(end-start)*3:i+3
      sum+=(a[before]-2*a[i]+a[after])**2
    }
    return sum
  }
  for(const angle of [0,-.55,.4]){
    new Quaternion().setFromAxisAngle(new Vector3(1,0,0),angle).toArray(model.rotations,8)
    rig.update(model,{skin:'#facbad'})
    rig.surface(model)
    const raw=normals(g.attributes.position.array,g.index.array)
    assert.ok(roughness(n)<roughness(raw))
    for(let i=0;i<w.length;i++)if(w[i]>0&&w[i]<=.25){
      const v=new Vector3().fromArray(n,3*i),original=new Vector3().fromArray(raw,3*i)
      assert.ok(Math.abs(v.length()-1)<1e-5)
      assert.ok(v.angleTo(original)<.163)
    }
  }
  rig.dispose()
})

test('a jagged collar stays outward through an isolated upper neck turn and returns to rest',()=>{
  const {body,model:m}=tube()
  for(let k=0;k<48;k++)m.positions[3*(49+k)+1]+=.008*Math.sin(2*Math.PI*11*k/48)
  m.normals=normals(m.positions,body.triangles)
  m.joints=m.joints.slice()
  const rig=animeAttachment(body)
  const g=rig.group.getObjectByName('Anime neck').geometry,t=g.index.array
  const w=g.attributes.neck.array,p=g.attributes.position.array
  const pivot=new Vector3().fromArray(m.restJoints,3)
  const at=i=>new Vector3().fromArray(p,3*i)
  let neutral
  for(const [axis,angle] of [['y',0],['y',45],['y',-45],['x',26],['z',30],['y',0]]){
    const q=new Quaternion().setFromAxisAngle(new Vector3().setComponent('xyz'.indexOf(axis),1),angle*Math.PI/180)
    q.toArray(m.rotations,4)
    q.toArray(m.rotations,8)
    new Vector3().fromArray(m.restJoints,6).sub(pivot).applyQuaternion(q).add(pivot).toArray(m.joints,6)
    rig.update(m,{skin:'#facbad'})
    rig.surface(m)
    // The shoulder side of the fade is at the highest step, so it
    // cannot create a different skin colour at a lower shared vertex.
    const plane=rig.group.getObjectByName('Anime neck').material.uniforms.neckFade.value
    const height=i=>plane.x*p[3*i]+plane.y*p[3*i+1]+plane.z*p[3*i+2]+plane.w
    let peak=-Infinity
    for(let i=0;i<w.length;i++){
      if(w[i]===0)peak=Math.max(peak,height(i))
      if(w[i]===.25)assert.ok(Math.abs(height(i)-1)<1e-5)
    }
    assert.ok(Math.abs(peak)<1e-5)
    const edges=new Map()
    let checked=0
    for(let i=0;i<t.length;i+=3){
      const a=t[i],b=t[i+1],c=t[i+2]
      if(Math.max(w[a],w[b],w[c])>.25)continue
      const normal=at(b).sub(at(a)).cross(at(c).sub(at(a)))
      assert.ok(normal.lengthSq()>1e-14)
      for(let j=0;j<3;j++){
        const u=t[i+j],v=t[i+(j+1)%3]
        const adjacent=edges.get(u*w.length+v)
        if(adjacent){
          assert.ok(normal.dot(adjacent)>0,`fold across edge ${u}–${v} at ${axis} ${angle}°`)
          checked++
        }
        edges.set(v*w.length+u,normal)
      }
    }
    assert.ok(checked>0)
    if(!angle){
      neutral??=p.slice()
      assert.deepEqual(p,neutral)
    }
  }
  rig.dispose()
})
