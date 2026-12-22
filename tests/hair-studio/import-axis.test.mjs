import test from 'node:test'
import assert from 'node:assert/strict'
import {readWig,fitDefaults,fittedGeometry} from '../../src/hair-studio/import.js'
import {example} from '../../src/hair-studio/example.js'
import {wigPlacement} from '../../src/hair-studio/wig-fit.js'

function wigFile(zUp,scale){
  const {positions,indices}=example()
  const lines=[]
  for(let k=0;k<positions.length;k+=3){
    const x=positions[k],y=positions[k+1]+1.61,z=positions[k+2]
    lines.push('v '+(zUp?[x,-z,y]:[x,y,z]).map(v=>v*scale).join(' '))
  }
  for(let k=0;k<indices.length;k+=3)lines.push('f '+[indices[k]+1,indices[k+1]+1,indices[k+2]+1].join(' '))
  return new File([lines.join('\n')],'bob.obj')
}
test('importing a Z-up wig in cm yields the same preview geometry as Y up in metres',async()=>{
  const meshes=[]
  for(const [axis,scale] of [['y',1],['z',100]]){
    const data=await readWig(wigFile(axis==='z',scale))
    assert.equal(data.up,axis)
    assert.ok(data.fit)
    const before=data.positions.slice()
    const geo=fittedGeometry(data,{...fitDefaults,...data.fit,up:data.up})
    assert.deepEqual(data.positions,before)
    meshes.push(geo.attributes.position.array)
    geo.dispose()
  }
  assert.ok(meshes[0].every((x,i)=>Math.abs(x-meshes[1][i])<1e-5))
})
// Write the bob as a GLB in metres. The rigged file follows Blender's export
// of an FBX rig. The hair node sits under an armature that is turned a
// quarter and scaled to centimetres, and its one joint cancels both.
function wigGLB(rigged){
  const {positions,indices}=example()
  for(let k=1;k<positions.length;k+=3)positions[k]+=1.61
  const count=positions.length/3
  const doc={asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],nodes:[{name:'Hair',mesh:0}],
    meshes:[{primitives:[{attributes:{POSITION:0},indices:1}]}],
    accessors:[{bufferView:0,componentType:5126,count,type:'VEC3',min:[-1,0,-1],max:[1,2,1]},
      {bufferView:1,componentType:5125,count:indices.length,type:'SCALAR'}]}
  const parts=[positions,indices]
  if(rigged){
    doc.scenes[0].nodes=[1]
    doc.nodes[0].skin=0
    doc.nodes.push({name:'Armature',rotation:[Math.SQRT1_2,0,0,Math.SQRT1_2],scale:[.01,.01,.01],children:[0,2]},{name:'Head'})
    doc.skins=[{joints:[2],inverseBindMatrices:2}]
    doc.meshes[0].primitives[0].attributes.JOINTS_0=3
    doc.meshes[0].primitives[0].attributes.WEIGHTS_0=4
    doc.accessors.push({bufferView:2,componentType:5126,count:1,type:'MAT4'},
      {bufferView:3,componentType:5121,count,type:'VEC4'},{bufferView:4,componentType:5126,count,type:'VEC4'})
    const weights=new Float32Array(count*4)
    for(let k=0;k<weights.length;k+=4)weights[k]=1
    parts.push(new Float32Array([100,0,0,0,0,0,-100,0,0,100,0,0,0,0,0,1]),new Uint8Array(count*4),weights)
  }
  let length=0
  doc.bufferViews=parts.map(part=>{
    const view={buffer:0,byteOffset:length,byteLength:part.byteLength}
    length+=part.byteLength
    return view
  })
  doc.buffers=[{byteLength:length}]
  const text=Buffer.from(JSON.stringify(doc))
  const jsonLength=(text.length+3)&~3
  const out=Buffer.alloc(jsonLength+length+28,32)
  const word=(i,v)=>out.writeUInt32LE(v,i)
  word(0,0x46546c67);word(4,2);word(8,out.length);word(12,jsonLength);word(16,0x4e4f534a)
  text.copy(out,20);word(20+jsonLength,length);word(24+jsonLength,0x004e4942)
  for(const [i,part] of parts.entries())Buffer.from(part.buffer).copy(out,28+jsonLength+doc.bufferViews[i].byteOffset)
  return new File([out],'bob.glb')
}
test('a wig skinned to a turned, centimetre armature imports as a viewer shows it',async()=>{
  const plain=await readWig(wigGLB(false)),rigged=await readWig(wigGLB(true))
  assert.equal(plain.up,'y')
  assert.ok(plain.fit)
  assert.deepEqual(rigged.indices,plain.indices)
  assert.ok(plain.positions.every((x,i)=>Math.abs(x-rigged.positions[i])<1e-5))
  assert.deepEqual(rigged.fit,plain.fit)
})
test('a local-space bob can be recognized without a world-space head offset',()=>{
  const data=example()
  assert.equal(wigPlacement(data,true).up,'y')
  const p=data.positions
  for(let i=1;i<p.length;i+=3)[p[i],p[i+1]]=[-p[i+1],p[i]]
  assert.equal(wigPlacement(data,true).up,'z')
  assert.equal(wigPlacement(data,false).up,'y')
})
