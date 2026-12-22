import test from 'node:test'
import assert from 'node:assert/strict'
import {Color} from 'three'
import {strFromU8,strToU8,unzipSync} from 'fflate'
import {N,stride,settings,guides} from '../../src/hair-studio/curves.js'
import {pigmentSampler,rootLength} from '../../src/hair-studio/root-pigment.js'
import {buildLocks} from '../../src/hair-studio/locks/build.js'
import {hybridHair} from '../../src/hair-studio/locks/render.js'
import {staticMesh} from '../../src/hair-studio/locks/game.js'
import {portraitArchive} from '../../src/hair-studio/locks/portrait-bake.js'
import {readPortrait} from '../../src/hair-studio/locks/portrait-player.js'
import {loadPortrait} from '../../src/hair-studio/locks/portrait-viewer.js'
import {runtimeZip} from '../../src/hair-studio/locks/runtime.js'
import {shellTint} from '../../src/hair-studio/shell-tint.js'

const count=48,ids=Uint16Array.from({length:count},(_,i)=>i%2)
const fibers={out:new Float32Array(count*stride),ids,cut:'custom',holds:Float32Array.of(.25,.25),
  zones:Uint8Array.of(2,2),keys:Uint32Array.from({length:count},(_,i)=>i),wispStart:2}
for(let i=0;i<count;i++)for(let j=0;j<N;j++){
  const t=j/(N-1)
  fibers.out.set([(ids[i]?1:-1)*(.035+.045*Math.sin(t*2)+.004*Math.sin(i)),
    1.72-(ids[i]?.24:.16)*t,.01+.001*i+.005*Math.sin(t*9)],i*stride+j*3)
}
const groom={...settings('custom'),strandDetail:true,accent:'#ee2012',rootColor:'#1515fa',rootLength:20,
  edits:[{op:'Tint',hits:[[0,1],[1,1]]}]}
const look={hairColor:'#35db16',groom}
const offsets=(a,b)=>[a,b,...Array(guides-2).fill(0)]
const bake=buildLocks(fibers),locks=bake.rig.parent.length
const motion=[new Float32Array(locks*N*4),
  Float32Array.from({length:locks*N*4},(_,i)=>i%4?0:.012*(Math.floor(i/4)%N)/(N-1))]

test('full-length accent is opt-in and regrowth uses optical density and rest distance',()=>{
  const tint=new Color(look.hairColor),accent=new Color(groom.accent),root=new Color(groom.rootColor)
  const legacy=pigmentSampler({...groom,strandDetail:false},tint)
  assert.deepEqual(legacy(1,0,0,0),tint)
  assert.equal(legacy(1,1,.2,0).getHex(),accent.getHex())
  const painted=pigmentSampler({...groom,rootLength:0},tint)
  assert.equal(painted(1,0,0,0).getHex(),accent.getHex())
  const sample=pigmentSampler(groom,tint)
  assert.deepEqual(sample(1,0,0,0),root)
  assert.equal(sample(1,.25,.04,0).getHex(),accent.getHex())
  const arc=.845*.020+.007
  const mid=sample(1,.16,arc,0).clone()
  assert.deepEqual(sample(1,.1,arc,0),mid)
  for(const c of ['r','g','b'])assert.ok(Math.abs(mid[c]-Math.sqrt(root[c]*accent[c]))<1e-7)
})

test('root paint clamps before the optical blend, including when the base length is zero',()=>{
  const s={...groom,rootOffsets:offsets(-120,120)}
  assert.equal(rootLength({},0),0)
  assert.equal(rootLength(s,0),0)
  assert.equal(rootLength(s,1),.12)
  assert.equal(rootLength(s,guides-1),.02)
  const paint=pigmentSampler({...s,rootLength:0},new Color(look.hairColor))
  assert.equal(paint(1,0,0,0).getHexString(),groom.accent.slice(1))
  assert.equal(paint(1,0,0,1).getHexString(),groom.rootColor.slice(1))
  assert.equal(paint(1,.8,.17,1).getHexString(),groom.accent.slice(1))
})

test('Hybrid keeps a single rest-length texture through color, pose and clay changes',()=>{
  const view=hybridHair(bake,fibers)
  const u=view.mesh.children[0].material.uniforms,arc=u.arcMap.value,version=arc.version
  assert.equal(arc.image.data,bake.rig.frames.arcLengths)
  view.update(look)
  assert.deepEqual(u.rootSpan.value.toArray(),[.02,.014])
  assert.deepEqual(u.rootDye.value,new Color(groom.rootColor))
  view.applyMotion(motion[1])
  for(const shade of ['clay','rig']){
    view.update({...look,shade})
    assert.deepEqual(u.rootDye.value,u.tint.value)
    assert.deepEqual(u.accent.value,u.tint.value)
  }
  view.update({...look,groom:{...groom,strandDetail:false}})
  assert.ok(u.rootSpan.value.x<0)
  assert.equal(u.arcMap.value,arc)
  assert.equal(arc.version,version)
  view.dispose()
})

test('static GLB cards carry distinct colors at the root and along the dyed lengths',()=>{
  const mesh=staticMesh(bake,fibers,look),color=mesh.geometry.attributes.color
  const root=bake.cards.stations.indexOf(0),tip=bake.cards.stations.indexOf(N-1)
  assert.ok(color.getZ(root)>.1&&color.getX(root)<.02)
  assert.ok(color.getX(tip)>.1&&color.getZ(tip)<.02)
  mesh.dispose()
})

test('a mixed lock averages clamped lengths while fine fibers track in-place brush edits',()=>{
  const s={...groom,rootOffsets:offsets(-120,120)}
  const group=bake.clusters.groups.find(g=>g.length>=2)
  const mixed={...fibers,ids:new Uint16Array(count)}
  mixed.ids[group[0]]=1
  const view=hybridHair(bake,mixed),core=view.mesh.children[0]
  const card=core.geometry.attributes.dyeWeight,map=core.material.uniforms.fiberInfo.value
  const index=bake.cards.lockIds.indexOf(bake.fiberLocks[group[0]])
  const fine=i=>map.image.data[group[i]*4+2]
  const length=x=>Math.floor((-x-1)/4096)*120/4095
  view.update({...look,groom:s})
  assert.equal(fine(0),-16777216)
  assert.equal(length(fine(1)),0)
  assert.ok(Math.abs(length(card.getX(index))-120/group.length)<.015)
  const version=map.version
  view.update({...look,groom:s},true)
  assert.equal(map.version,version)
  s.rootOffsets[1]=12.5
  view.update({...look,groom:s})
  assert.ok(Math.abs(length(fine(0))-32.5)<.015)
  s.rootOffsets.fill(0)
  view.update({...look,groom:s})
  assert.equal(fine(0),1)
  assert.equal(card.getX(index),1)
  view.dispose()
})

function packet(s){
  const {files,info}=portraitArchive(bake,fibers,{...look,groom:s},
    {player:'test',motion,fps:25,loop:true,clipName:'Turn'})
  const manifest={portrait:info,motion:{name:'Turn',fps:25,loop:true,frames:3,duration:.08},source:{fibers:count,locks}}
  return {bytes:files['portrait.bin'],manifest}
}

test('portrait packets store regrowth once, validate it and omit unused distance data',async()=>{
  const {bytes,manifest}=packet(groom)
  const {a,m}=readPortrait(bytes,manifest)
  assert.deepEqual(a.arcLengths,bake.rig.frames.arcLengths)
  const clips=await loadPortrait(bytes,manifest),x=clips.create(),y=clips.create()
  const u=x.root.children[0].material.uniforms
  assert.deepEqual(u.rootSpan.value.toArray(),[.02,.014])
  assert.deepEqual(u.rootDye.value,new Color(groom.rootColor))
  assert.equal(u.arcMap.value,y.root.children[0].material.uniforms.arcMap.value)
  x.dispose();y.dispose();clips.dispose()
  const invalid=bytes.slice(),view=new DataView(invalid.buffer)
  const start=(8+view.getUint32(4,true)+3)&~3
  view.setFloat32(start+m.layout.arcLengths.offset+4,-1,true)
  assert.throws(()=>readPortrait(invalid,manifest),/root distances/)
  for(const strandDetail of [true,false]){
    const pkg=packet({...groom,strandDetail,rootLength:0})
    const {m,a}=readPortrait(pkg.bytes,pkg.manifest)
    assert.equal(a.arcLengths,undefined)
    assert.deepEqual(m.rootSpan,strandDetail?[0,.014]:undefined)
  }
})

test('portrait root paint carries exact guide bindings and rejects corrupt packed values',async()=>{
  const {bytes,manifest}=packet({...groom,rootLength:0,rootOffsets:offsets(120,0)})
  const {a,m}=readPortrait(bytes,manifest)
  assert.equal(m.packedDye,true)
  assert.equal(m.rootSpan[0],0)
  assert.deepEqual(a.arcLengths,bake.rig.frames.arcLengths)
  assert.equal(a.info[2],-16777216)
  assert.equal(a.info[6],-4096)
  const clips=await loadPortrait(bytes,manifest),actor=clips.create()
  assert.equal(actor.root.children[0].geometry.attributes.dyeWeight.normalized,false)
  actor.dispose();clips.dispose()
  const view=new DataView(bytes.buffer),start=(8+view.getUint32(4,true)+3)&~3
  view.setFloat32(start+m.layout.info.offset+8,-1.5,true)
  assert.throws(()=>readPortrait(bytes,manifest),/fiber dye/)
  view.setFloat32(start+m.layout.dye.offset,0,true)
  assert.throws(()=>readPortrait(bytes,manifest),/card dye/)
  assert.ok(Buffer.from(packet(groom).bytes).equals(packet({...groom,rootOffsets:offsets(0,0)}).bytes))
})

async function runtime(s){
  const files={'style.json':strToU8(JSON.stringify({groom:s,samples:N})),
    'hold.f32':new Uint8Array(fibers.holds.buffer),'rest.f32':new Uint8Array(2*stride*4),
    'links.u16':new Uint8Array(ids.buffer),'fibers.f32':new Uint8Array(fibers.out.buffer)}
  const archive=unzipSync(await runtimeZip(files,bake,fibers))
  const m=JSON.parse(strFromU8(archive['locks/manifest.json']))
  return {archive,m}
}

test('runtime pigment metadata and shader use the original rest stations',async()=>{
  const {archive,m}=await runtime(groom)
  assert.deepEqual(m.pigment,{rootDye:new Color(groom.rootColor).toArray(),rootSpan:[.02,.014]})
  assert.deepEqual(new Float32Array(archive[m.arrays['frames.arcLengths'].file].slice().buffer),bake.rig.frames.arcLengths)
  assert.match(strFromU8(archive[m.binding.shader]),/vec3 hairPigment/)
  assert.equal(m.arrays.guideRootLengths,undefined)
  const painted=await runtime({...groom,rootOffsets:offsets(-22,30)})
  const values=painted.archive[painted.m.arrays.guideRootLengths.file]
  assert.deepEqual(new Float32Array(values.slice().buffer),Float32Array.of(0,.05))
})

test('a console portrait of a designed shell carries its colour correction; any other groom its raw colours',()=>{
  // The player draws with the editor's shaders, so it gets what render.js draws (shell-tint.js).
  const raw=readPortrait(packet(groom).bytes,packet(groom).manifest).m
  const shell={...groom,strandOnly:true,shellTint:true}
  const {bytes,manifest}=packet(shell),{m}=readPortrait(bytes,manifest)
  const rgb=hex=>new Color(hex).toArray()
  assert.deepEqual([raw.tint,raw.accent,raw.rootDye],[rgb(look.hairColor),rgb(groom.accent),rgb(groom.rootColor)])
  assert.deepEqual([m.tint,m.accent,m.rootDye],[rgb(shellTint(look.hairColor)),rgb(shellTint(groom.accent)),rgb(shellTint(groom.rootColor))])
  assert.notDeepEqual(m.tint,raw.tint)
})
