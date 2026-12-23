import test from 'node:test'
import assert from 'node:assert/strict'
import {BufferGeometry,Float32BufferAttribute,Mesh,OrthographicCamera} from 'three'
import {renderMasks,measureMasks} from '../../scripts/qa/match-eval/mouth-masks.js'

function mesh(rects,skin=false){
  const p=[],f=[],band=[]
  for(const [x,y,X,Y,z,Z=z] of rects){
    const n=p.length/3
    p.push(x,-y,z,X,-y,Z,X,-Y,Z,x,-Y,z)
    f.push(n,n+1,n+2,n,n+2,n+3)
    for(let i=0;i<4;i++)band.push(1,-1,1)
  }
  const g=new BufferGeometry()
  g.setAttribute('position',new Float32BufferAttribute(p,3))
  if(skin)g.setAttribute('lipBand',new Float32BufferAttribute(band,3))
  g.setIndex(f)
  return new Mesh(g)
}
const camera=new OrthographicCamera(0,8,0,-8,.1,20)
camera.position.z=10
camera.updateMatrixWorld()
const draw=(body,teeth)=>renderMasks({body,teeth,camera,width:8,height:8,rect:{x:0,y:0,w:8,h:8},
  crowns:[{first:0,last:6,lower:false,incisor:true},{first:6,last:12,lower:true}]})

test('depth hides lower teeth behind lip and retains separate left contact and right clearance',()=>{
  const {mask,penetration}=draw(mesh([[0,3,4,8,2],[4,5,8,8,2]],true),mesh([[1,1,7,3,1],[1,3,7,6,1]]))
  assert.equal(penetration,false)
  const m=measureMasks(mask,8,8,4)
  assert.equal(m.upperPixels,12)
  assert.equal(m.lowerPixels,6)
  assert.equal(m.lipPixels,32)
  assert.deepEqual(m.columns.map(c=>c.gap),[null,0,0,0,2,2,2,null])
  assert.deepEqual(m.columns[5],{x:5,edge:2,lip:5,gap:2})
  assert.deepEqual(m.left,{paired:3,touching:3,contact:true})
  assert.deepEqual(m.right,{paired:3,touching:0,contact:false})
  assert.equal(m.contact,true)
  assert.equal(m.lowerExposed,true)
})

test('opaque non-lip skin occludes crowns and no paired edge is unknown',()=>{
  const body=mesh([[0,0,8,8,3],[0,0,8,8,0]],true)
  for(let i=0;i<4;i++)body.geometry.attributes.lipBand.setY(i,1)
  const {mask}=draw(body,mesh([[0,0,8,4,1],[0,4,8,8,1]]))
  const m=measureMasks(mask,8,8,4)
  assert.equal(m.contact,null)
  assert.equal(m.lowerExposed,false)
  assert.equal(m.upperPixels+m.lipPixels,0)
})

test('a genuine 3D surface crossing flags penetration, coplanar contact does not',()=>{
  const body=mesh([[0,0,8,8,2]],true)
  assert.equal(draw(body,mesh([[1,2,7,6,1,3],[0,6,8,8,1]])).penetration,true)
  assert.equal(draw(body,mesh([[1,2,7,6,2],[0,6,8,8,1]])).penetration,false)
})

test('central and lateral upper incisors exclude the canines and all lower crowns',async()=>{
  const {classifyCrowns}=await import('../../scripts/qa/match-eval/mouth-masks.js')
  const crowns=classifyCrowns(Array.from({length:28},(_,id)=>({id,lower:id>=14})))
  assert.deepEqual(crowns.filter(c=>c.incisor).map(c=>c.id),[5,6,7,8])
})

test('a lip in front of an incisor clips its edge, missing lip is not a zero gap',()=>{
  const {mask}=draw(mesh([[1,3,4,7,3]],true),mesh([[1,1,7,5,2],[1,5,4,6,1]]))
  const m=measureMasks(mask,8,8,4)
  assert.equal(m.upperPixels,18)
  assert.deepEqual(m.columns[2],{x:2,edge:2,lip:3,gap:0})
  assert.deepEqual(m.columns[4],{x:4,edge:4,lip:null,gap:null})
  assert.equal(m.right.contact,null)
  assert.equal(m.lowerExposed,false)
})

test('blind writer separates opaque cards, stage keys, masks and label template',async t=>{
  const {saveCandidates,writeBlindSet}=await import('../../scripts/qa/match-eval/mouth-files.mjs')
  const {mkdtemp,readFile,readdir,rm}=await import('node:fs/promises')
  const {tmpdir}=await import('node:os')
  const {join}=await import('node:path')
  const dir=await mkdtemp(join(tmpdir(),'mouth-test-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const cards=[],tried=[{name:'biteL'}],png='data:image/png;base64,AA=='
  const measures=measureMasks(new Uint8Array(4),2,2,1)
  const frames=['before','after'].map(stage=>({index:0,stage,measures,card:png,masks:{upper:png,lower:png,lip:png}}))
  const result={steps:[{mouthState:{tried}}],mouthCapture:{frames}}
  await saveCandidates(dir,'testrow',result,cards)
  await writeBlindSet(dir,cards)
  const ids=Object.keys(JSON.parse(await readFile(join(dir,'reviewer/labels.json'))))
  const key=JSON.parse(await readFile(join(dir,'analysis/testrow.key.json')))
  assert.equal(ids.length,2)
  assert.deepEqual((await readdir(join(dir,'reviewer'))).sort(),['crops','labels.json'])
  assert.deepEqual((await readdir(join(dir,'reviewer/crops'))).sort(),ids.map(id=>id+'.png').sort())
  assert.equal((await readdir(join(dir,'analysis/masks'))).length,6)
  for(const id of ids){
    assert.match(id,/^[a-f0-9-]{36}$/)
    assert.equal(key[id].recipe,'biteL')
    assert.equal(tried[0].capture[key[id].stage].id,id)
  }
  assert.equal(JSON.stringify(result).includes('base64'),false)
})

test('blind scoring excludes unclear labels and unknown predictions',async()=>{
  const {confusion}=await import('../../scripts/qa/match-eval/score-mouth.mjs')
  const rows=[['yes',true],['no',false],['no',true],['unclear',true],['yes',null]]
    .map(([a,b])=>({truth:{contact:a},prediction:{contact:b}}))
  assert.deepEqual(confusion(rows,'contact'),{tp:1,tn:1,fp:1,fn:0,unclear:1,unknown:1,precision:.5,recall:1,balancedAccuracy:.75})
})

test('one pixel of clearance is not contact on either side',()=>{
  const {mask}=draw(mesh([[0,4,8,8,2]],true),mesh([[1,1,7,3,1],[1,5,7,6,1]]))
  const m=measureMasks(mask,8,8,4)
  assert.equal(m.columns[3].gap,1)
  assert.equal(m.paired,6)
  assert.equal(m.touching,0)
  assert.equal(m.contact,false)
  assert.equal(m.left.contact,false)
  assert.equal(m.right.contact,false)
})
