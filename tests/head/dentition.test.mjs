import test from 'node:test'
import assert from 'node:assert/strict'
import {BufferGeometry,BufferAttribute,Matrix4,Vector3} from 'three'
import {buildDentition} from '../../src/head/dentition.js'
import {slidingContact} from '../../src/head/occlusion.js'
import {tongueFit} from '../../src/head/tongue-fit.js'
import {dentalFrames,jawMatrix,posedJaws} from '../../src/head/dental-frame.js'
import {teethControls} from '../../src/head/catalog.js'
import {HEAD,TEETH} from '../../src/head/archive.js'
import {MeshBVH} from 'three-mesh-bvh'
import {dentalColors} from '../../src/head/dental-color.js'
import {crownShadows} from '../../src/portrait/crown-shadows.js'
import {portableDentition} from '../../src/studio/enamel-export.js'

test('two independent procedural arches have stable crown and gum ranges',()=>{
  const shape=buildDentition()
  const {arches,positions,colors,indices}=shape
  assert.equal(arches.length,2)
  assert.equal(arches[0].start,0)
  assert.equal(arches[0].end,arches[1].start)
  assert.equal(arches[1].end*3,positions.length)
  assert.equal(positions.length,colors.length)
  assert.equal(indices.length,165232*3)
  assert.ok(colors.every(v=>v>=0&&Number.isFinite(v)))
  const g=new BufferGeometry()
  g.setAttribute('position',new BufferAttribute(positions,3))
  g.setIndex(new BufferAttribute(indices,1))
  g.computeVertexNormals()
  assert.ok(g.attributes.normal.array.every(Number.isFinite))
  for(const {start,gums,end} of arches)assert.ok(start<gums&&gums<end)
  const boundaries=arches.flatMap(a=>[a.gums,a.end])
  for(let i=0;i<indices.length;i+=3){
    const part=boundaries.findIndex(b=>indices[i]<b)
    assert.ok(part>=0)
    assert.equal(boundaries.findIndex(b=>indices[i+1]<b),part)
    assert.equal(boundaries.findIndex(b=>indices[i+2]<b),part)
  }
})

test('lower incisor gum roots clear a shallow chin fold on a tight smile',()=>{
  const {positions,arches}=buildDentition()
  const {gums,wall}=arches[1]
  // Synthetic curved skin patch in mandibular space (mm). The margin
  // and crowns sit above this patch and should retain their fullness.
  let checked=0
  for(let i=gums;i<wall;i++){
    const x=1000*positions[3*i],y=1000*positions[3*i+1]-1536,z=1000*positions[3*i+2]-92
    if(Math.abs(x)>10||y>-11)continue
    assert.ok(z<22.3-.019*x*x,'gum root reaches the surface of the chin')
    checked++
  }
  assert.ok(checked>100)
})

test('throat wall covers the rear opening without extending below the jaw at the sides',()=>{
  const {positions,arches}=buildDentition()
  const {wall,end}=arches[0]
  let centre=false,wide=false
  for(let i=wall;i<end;i++){
    const x=Math.abs(positions[3*i]),y=positions[3*i+1]-1.536,z=positions[3*i+2]
    if(x<.002&&y<-.032&&z<.06)centre=true
    if(x>.030&&Math.abs(y)<.005&&z>.08)wide=true
    if(x>.024)assert.ok(y>-.022,'side return protrudes under a short jaw')
    if(y<-.026)assert.ok(z<.070,'lower wall extends too far forward')
  }
  assert.ok(centre&&wide)
})

test('every tooth control edits the visible mesh without changing topology',()=>{
  const base=buildDentition()
  for(const {id,min,max} of teethControls){
    const low=buildDentition({[id]:min}),high=buildDentition({[id]:max})
    for(const shape of [low,high]){
      assert.ok(shape.positions.every(Number.isFinite),id)
      assert.deepEqual(shape.indices,base.indices,id)
      assert.deepEqual(shape.arches,base.arches,id)
    }
    assert.ok(high.positions.some((v,i)=>v!==low.positions[i]),id)
  }
  const shifted=buildDentition({lowerShift:1})
  const split=base.arches[1].start*3
  assert.deepEqual(shifted.positions.subarray(0,split),base.positions.subarray(0,split))
})

test('jaw frames carry the lower arch independently of the upper one',()=>{
  const points=[-1,0,-1, 1,0,-1, 0,0,0, -1,-.02,-1, 1,-.02,-1, 0,-.02,0]
  const origin=new Vector3(.01,0,.03)
  for(const [i,ids] of [[0,[0,1,2]],[1,[3,4,5]]]){
    const frame={ids,width:2,depth:1,inverse:[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]}
    const v=origin.clone().applyMatrix4(jawMatrix(frame,points))
    assert.ok(v.distanceTo(new Vector3(.01,-.02*i,.03))<1e-8)
  }
})

// Use separate collision detection on the final Float32 surfaces, in mm.
// The generator solves heights before it quantizes and seats the gum.
function dentalParts(shape){
  const {positions,indices,crowns,arches}=shape
  const position=new BufferAttribute(Float64Array.from(positions,v=>v*1000),3)
  function tree(index){
    const g=new BufferGeometry()
    g.setAttribute('position',position)
    g.setIndex(new BufferAttribute(index,1))
    return new MeshBVH(g,{maxLeafTris:5})
  }
  const teeth=crowns.map(({first,last})=>tree(indices.slice(first,last)))
  const gums=arches.map(({gums,wall})=>tree(indices.filter(i=>i>=gums&&i<wall)))
  return {teeth,gums}
}
const identity=new Matrix4()
function intersects(a,b,m=identity){
  const ids=a.geometry.index.array
  return a.bvhcast(b,m,{intersectsTriangles:(s,t,i,j)=>{
    if(a===b){
      if(i>=j)return false
      for(let k=3*i;k<3*i+3;k++)for(let h=3*j;h<3*j+3;h++)if(ids[k]===ids[h])return false
    }
    return s.intersectsTriangle(t)
  }})
}

// Synthetic millimetre-scale jaw anchors with an independent mouth lining.
// No data from a character package is required for these tests.
function jawSample(x,y,z){
  const points=new Float64Array(3*10)
  const jaws=[1.55,1.526].map((h,i)=>{
    const [a,b,c]=i?[x,h+y,.111+z]:[0,h,.111]
    points.set([a-.024,b,c-.032,a+.024,b,c-.032,a,b,c],9*i)
    const inverse=new Matrix4().makeTranslation(0,-h,-.111).elements
    return {ids:[3*i,3*i+1,3*i+2],width:.048,depth:.032,inverse}
  })
  const toothUV=new Float32Array(20)
  for(let i=6;i<10;i++)toothUV[i*2+1]=.57
  const teeth=new Uint16Array([6,7,8,7,9,8])
  return {points,head:{layout:{jaws,toothUV,teeth},dentition:{closedFrame:identity.elements}}}
}

test('a sliding jaw clears the opposing crowns without rotating or deforming the arch',()=>{
  const shape=buildDentition(),copy=shape.positions.slice()
  const {teeth,gums}=dentalParts(shape)
  for(const [x,y,z] of [[0,0,0],[0,-.014,-.002],[0,0,.008],[-.01,0,0],[.009,0,.007]]){
    const {head,points}=jawSample(x,y,z)
    const [upper,lower]=posedJaws(head,points,shape)
    const relative=upper.clone().invert().multiply(lower)
    const e=relative.elements
    const rest=new Matrix4().makeTranslation(x,y,z)
    for(let i=0;i<16;i++)if(i!==13)assert.ok(Math.abs(e[i]-rest.elements[i])<1e-8)
    if(x===0&&z<=0)assert.ok(Math.abs(e[13]-y)<1e-8)
    else{
      assert.ok(e[13]<y-.0005)
      assert.ok(slidingContact(shape,relative)<1e-8)
      // The same cached contact grid must give the same result on reuse.
      const again=slidingContact(shape,rest)
      assert.ok(Math.abs(again-(y-e[13]))<1e-8)
    }
    for(const i of [12,13,14])e[i]*=1000
    const a=[...teeth.slice(0,14),gums[0]],b=[...teeth.slice(14),gums[1]]
    for(const top of a)for(const bottom of b)assert.ok(!intersects(top,bottom,relative))
  }
  assert.deepEqual(shape.positions,copy)
})

test('the tongue fit follows the moving arches without writing into facial animation',()=>{
  const shape=buildDentition({narrow:.8})
  const {head,points}=jawSample(.004,0,.007)
  // A soft patch extending in front of both incisor rows.
  points.set([-.003,1.54,.119, .003,1.54,.119, -.003,1.541,.121, .003,1.541,.121],18)
  const raw=points.slice()
  const jaws=posedJaws(head,points,shape)
  const fit=tongueFit(head,points,jaws,shape)
  const {teeth}=dentalParts(shape)
  const p=new Vector3()
  for(let id=6;id<10;id++){
    fit(p,id)
    assert.ok(p.z<.115&&p.z>.084)
    assert.ok(p.y>1.51&&p.y<1.55)
    const test=p.clone().multiplyScalar(1000)
    for(const crown of teeth.slice(0,14)){
      assert.ok(crown.closestPointToPoint(test).distance>.02)
    }
  }
  assert.deepEqual(points,raw)
})

test('short, worn and irregular crowns stay embedded without folding or crossing the bite',()=>{
  const cases=[
    {length:-1,wear:1,frontPair:-1,recession:1,canine:1,spacing:-1,variation:1,irregularity:1},
    {length:1,overbite:1,canine:1,overjet:-1,upperShift:-1,lowerShift:1,irregularity:1,spacing:-1},
    {overbite:.61,overjet:-.46,length:.16,spacing:-.9,canine:.94,wear:.72,irregularity:1,seed:865}
  ]
  const relative=new Matrix4().makeRotationZ(.008).setPosition(.0117,.0002,-.00025)
  for(const values of cases){
    const shape=buildDentition({...values,closedFrame:relative.elements})
    const {teeth,gums}=dentalParts(shape)
    const m=relative.clone()
    for(const i of [12,13,14])m.elements[i]*=1000
    assert.equal(teeth.length,28)
    assert.ok(Math.max(...shape.relief)<.004,'extreme intrusion')
    for(const [i,a] of teeth.entries()){
      assert.ok(!intersects(a,a),'folded crown '+i)
      assert.ok(intersects(a,gums[i<14?0:1]),'unseated '+i)
      if((i+1)%14)assert.ok(!intersects(a,teeth[i+1]),'adjacent '+i)
      if(i<14){
        for(let j=14;j<28;j++)assert.ok(!intersects(a,teeth[j],m),'opposing '+i+' / '+j)
        assert.ok(!intersects(a,gums[1],m),'lower gum '+i)
      }else assert.ok(!intersects(gums[0],a,m),'upper gum '+i)
    }
    for(const gum of gums)assert.ok(!intersects(gum,gum),'folded gum')
    assert.ok(!intersects(gums[0],gums[1],m))
  }
})

test('placement edits reuse an immutable sculpt and seeds only affect irregular teeth',()=>{
  const cache={}
  const original=buildDentition({},cache)
  const fresh=cache.parts
  const shifted=buildDentition({lowerShift:1,narrow:.55,overjet:-.42},cache)
  assert.equal(cache.parts,fresh)
  assert.deepEqual(shifted.positions,buildDentition({lowerShift:1,narrow:.55,overjet:-.42}).positions)
  assert.deepEqual(buildDentition({seed:83},cache).positions,original.positions)
  const uneven=buildDentition({seed:83,irregularity:.9},cache)
  assert.notDeepEqual(uneven.positions,buildDentition({seed:13,irregularity:.9},cache).positions)
  assert.deepEqual(buildDentition({seed:83,irregularity:.9},cache).positions,uneven.positions)
  for(const i of [1,4,8]){
    assert.deepEqual(buildDentition({variation:i/8}).positions,buildDentition({variation:1,variant:i}).positions)
  }
})

test('dental color and portable maps preserve edits independently of the viewport',()=>{
  const shape=buildDentition({recession:.51,spacing:.4})
  const weights={TeethColor:[1,1,1],GumColor:[1,1,1],PlaqueColor:[.33,.14,.035],Whiteness:.7}
  const paint=settings=>{
    const color=new BufferAttribute(new Float32Array(shape.colors.length),3)
    dentalColors(shape,color,{...weights,...settings})
    return color
  }
  const clean=paint({}),stained=paint({PlaqueAmount:1}),mid=paint({PlaqueAmount:.5})
  const {gums,wall}=shape.arches[0]
  let dark=0
  for(let i=0;i<gums;i++){
    assert.ok(stained.getY(i)<=mid.getY(i)&&mid.getY(i)<=clean.getY(i))
    if(stained.getY(i)<.65*clean.getY(i))dark++
  }
  assert.ok(dark>gums*.18)
  assert.deepEqual(stained.array.subarray(gums*3,wall*3),clean.array.subarray(gums*3,wall*3))
  const g=new BufferGeometry()
  g.setAttribute('tissue',new BufferAttribute(shape.tissue,4))
  g.setAttribute('crownId',new BufferAttribute(new Int8Array(shape.tissue.length/4),1))
  g.setAttribute('color',stained)
  g.setAttribute('restPoint',new BufferAttribute(shape.positions.map((x,i)=>1000*x-[0,1536,92][i%3]),3))
  const copy=g.clone(),bake=portableDentition(copy,{roughness:.27})
  try{
    assert.ok(g.attributes.tissue&&g.attributes.restPoint)
    assert.ok(!copy.attributes.tissue&&!copy.attributes.restPoint)
    assert.ok(g.attributes.crownId&&!copy.attributes.crownId)
    assert.ok(copy.attributes.uv.array.every(x=>x>=0&&x<=1))
    assert.ok(copy.attributes.color.array.every(Number.isFinite))
    const uv=copy.attributes.uv
    const first=shape.crowns[0]
    assert.ok(uv.getY(first.start)+.012<uv.getY(first.start+18*52))
    for(const key of ['map','roughnessMap','normalMap'])assert.ok(bake.mat[key]?.image.width>=512)
  }finally{bake.dispose();copy.dispose();g.dispose()}
})

test('compatibility edits to the front pair cannot move the jaw attachments',()=>{
  const base=new Float32Array(3*TEETH)
  const db={
    native:new Float32Array(3*(HEAD+TEETH)),toothUV:new Float32Array(2*TEETH),
    fit:[1,0,0,0,0,1,0,0,0,0,1,0],
    jointNames:['FACIAL_C_TeethUpper','FACIAL_C_TeethLower'],
    skinOffsets:new Uint32Array(HEAD+TEETH+1),skinWeights:new Float32Array(8).fill(1),
    skinIds:new Uint8Array([0,0,0,0,1,1,1,1])
  }
  for(let n=0;n<2;n++){
    const y=n?1.526:1.55
    const i=4*n
    base.set([-.024,y,.079,.024,y,.079,0,y,.111,0,y,.114],3*i)
    // The nearest front point is on a movable cutting edge. The third
    // point, farther away, is rigid and must drive the frame.
    db.toothUV[2*(i+3)+1]=n?.70:.88
    db.native.set([0,n?153.4:153.6,11.4],3*(HEAD+i+3))
  }
  for(let i=0;i<=TEETH;i++)db.skinOffsets[HEAD+i]=Math.min(i,8)
  const frames=dentalFrames(db,base)
  assert.deepEqual(frames.map(f=>f.ids),[[0,1,2],[4,5,6]])
  const edited=base.slice()
  edited[3*3+1]+=.003
  edited[7*3+2]-=.002
  for(const frame of frames)assert.deepEqual(jawMatrix(frame,edited).elements,jawMatrix(frame,base).elements)
})

test('contact shadows follow the individual jaws without colouring the exported geometry',()=>{
  const shape=buildDentition({wear:.85,irregularity:.92,spacing:.33})
  const geometry=new BufferGeometry()
  geometry.setAttribute('position',new BufferAttribute(shape.positions,3))
  const light=crownShadows()
  const shader={uniforms:{},vertexShader:'#include <begin_vertex>'}
  light.compile(shader)
  light.fit(geometry,shape)
  const jaws=[new Matrix4(),new Matrix4()]
  light.pose(jaws)
  const balls=shader.uniforms.crowns.value,ids=geometry.attributes.crownId
  assert.equal(balls.length,28)
  for(const [i,{start,end}] of shape.crowns.entries()){
    assert.equal(ids.getX(start),i)
    assert.equal(ids.getX(end-1),i)
    assert.ok(balls[i].w>.001&&balls[i].w<.008)
  }
  for(const {gums,wall} of shape.arches)assert.ok(ids.array.subarray(gums,wall).every(i=>i===-1))
  const before=balls.map(v=>v.clone())
  jaws[1].makeTranslation(.002,-.012,.004)
  light.pose(jaws)
  for(let i=0;i<28;i++){
    if(i<14)assert.deepEqual(balls[i],before[i])
    else{
      assert.ok(Math.abs(balls[i].y-before[i].y+.012)<1e-8)
      assert.ok(Math.abs(balls[i].x-before[i].x-.002)<1e-8)
    }
  }
  light.fit(geometry,buildDentition({wear:0,spacing:-.8}))
  light.pose(jaws)
  assert.notEqual(balls[6].y,before[6].y)
  assert.equal(geometry.attributes.crownId,ids)
  geometry.dispose()
})

test('portable enamel is rougher on worn cutting edges without tinting gums or changing metalness',()=>{
  const bake=wear=>{
    const g=new BufferGeometry()
    g.setAttribute('tissue',new BufferAttribute(new Float32Array([0,0,0,2]),4))
    g.setAttribute('color',new BufferAttribute(new Float32Array([.7,.6,.55]),3))
    g.setAttribute('restPoint',new BufferAttribute(new Float32Array(3),3))
    g.userData.dental={wear}
    const layer=portableDentition(g.clone(),{roughness:.27})
    const image=layer.mat.roughnessMap.image
    layer.dispose()
    g.dispose()
    return image
  }
  const clean=bake(0),worn=bake(1),half=bake(.5)
  const {width,height,data}=clean
  assert.equal(width,height)
  const edge=4*Math.round(.055*height)*width+1
  assert.equal(worn.data[edge]-data[edge],44)
  assert.equal(half.data[edge]-data[edge],22)
  const collar=4*Math.round(.37*height)*width
  assert.deepEqual(data.subarray(collar),worn.data.subarray(collar))
  for(let i=0;i<collar;i++){
    if(i%4===1)assert.ok(data[i]<=half.data[i]&&half.data[i]<=worn.data[i])
    else assert.equal(data[i],worn.data[i])
  }
})

test('overjet advances smoothly through the contact limit of an uneven bite',()=>{
  const cache={}
  let previous=-Infinity
  for(let step=-100;step<=-80;step+=2){
    const shape=buildDentition({seed:7,irregularity:.68,variation:.375,overjet:step/100},cache)
    const z=i=>shape.positions[shape.crowns[i].start*3+2]
    const distance=.5*(z(6)+z(7)-z(20)-z(21))
    assert.ok(distance>=previous-1e-7,'front teeth moved backwards at '+step)
    previous=distance
  }
})

test('the canine slider tapers the tip with a gentler change on the lower jaw',()=>{
  const neutral=buildDentition(),pointed=buildDentition({canine:1})
  function span(shape,index){
    const {positions:p,crowns,tissue}=shape
    let x0=Infinity,x1=-Infinity,z0=Infinity,z1=-Infinity
    for(let i=crowns[index].start;i<crowns[index].end;i++){
      if(tissue[i*4+1]>.05)continue
      x0=Math.min(x0,p[i*3]);x1=Math.max(x1,p[i*3])
      z0=Math.min(z0,p[i*3+2]);z1=Math.max(z1,p[i*3+2])
    }
    return Math.hypot(x1-x0,z1-z0)
  }
  for(const i of [4,9]){
    const upper=span(pointed,i)/span(neutral,i)
    const lower=span(pointed,i+14)/span(neutral,i+14)
    assert.ok(upper<.88&&lower<1&&upper<lower)
  }
})
