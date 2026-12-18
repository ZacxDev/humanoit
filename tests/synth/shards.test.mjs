import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {encodeLabels,decodeLabels,writeTar,readTar,tarHeader,sampleMembers,readSamples,sampleKey} from '../../scripts/synth/shards.js'

const labels=[[12.5,3.25,2],[0,383.999,1],[-4.75,1000.5,0]]

test('labels: literal byte layout (magic, count, size, x[], y[], vis[])',()=>{
  const b=encodeLabels(labels,384,256)
  assert.equal(b.length,16+9*3)
  assert.deepEqual([...b.subarray(0,4)],[0x48,0x4e,0x4c,0x31])
  const v=new DataView(b.buffer)
  assert.equal(v.getUint32(4,true),3);assert.equal(v.getUint32(8,true),384);assert.equal(v.getUint32(12,true),256)
  assert.equal(v.getFloat32(16,true),12.5);assert.equal(v.getFloat32(20,true),0);assert.equal(v.getFloat32(24,true),-4.75)
  assert.equal(v.getFloat32(28,true),3.25);assert.equal(v.getFloat32(36,true),1000.5)
  assert.deepEqual([...b.subarray(40,43)],[2,1,0])
})

test('labels: round trip',()=>{
  const d=decodeLabels(encodeLabels(labels,384,384))
  assert.equal(d.n,3);assert.equal(d.width,384)
  assert.deepEqual([...d.x],[12.5,0,-4.75]);assert.deepEqual([...d.y],[3.25,Math.fround(383.999),1000.5]);assert.deepEqual([...d.vis],[2,1,0])
  assert.throws(()=>decodeLabels(encodeLabels(labels,1,1).subarray(0,40)),/length/)
  assert.throws(()=>decodeLabels(new Uint8Array(43)),/Not a label/)
})

test('tar: round trip of members of awkward sizes',()=>{
  const members=[0,1,511,512,513,4000].map((n,i)=>({name:`m${i}.bin`,data:Uint8Array.from({length:n},(_,k)=>(k*31+i)&255)}))
  const tar=writeTar(members)
  assert.equal(tar.length%512,0)
  const back=readTar(tar)
  assert.deepEqual(back.map(m=>m.name),members.map(m=>m.name))
  back.forEach((m,i)=>assert.deepEqual([...m.data],[...members[i].data],m.name))
})

test('tar: header checksum is verified',()=>{
  const tar=writeTar([{name:'a.txt',data:new TextEncoder().encode('hi')}])
  tar[0]^=1
  assert.throws(()=>readTar(tar),/checksum/)
})

test('tar: system tar lists and extracts our archive byte-for-byte',()=>{
  const dir=mkdtempSync(join(tmpdir(),'synth-tar-'))
  try{
    const data=Uint8Array.from({length:1300},(_,k)=>k*7&255)
    writeFileSync(join(dir,'x.tar'),writeTar([{name:'00000042.jpg',data},{name:'00000042.json',data:new TextEncoder().encode('{"a":1}')}]))
    assert.equal(execFileSync('tar',['-tf',join(dir,'x.tar')],{encoding:'utf8'}),'00000042.jpg\n00000042.json\n')
    execFileSync('tar',['-xf',join(dir,'x.tar'),'-C',dir])
    assert.deepEqual([...readFileSync(join(dir,'00000042.jpg'))],[...data])
    assert.equal(readFileSync(join(dir,'00000042.json'),'utf8'),'{"a":1}')
    // And our reader reads an archive written by system tar.
    execFileSync('tar',['--format=ustar','-cf',join(dir,'y.tar'),'-C',dir,'00000042.jpg'])
    const back=readTar(new Uint8Array(readFileSync(join(dir,'y.tar'))))
    assert.equal(back.length,1);assert.equal(back[0].name,'00000042.jpg');assert.deepEqual([...back[0].data],[...data])
  }finally{rmSync(dir,{recursive:true,force:true})}
})

test('samples: members grouped back by key',()=>{
  assert.equal(sampleKey(42),'00000042')
  const jpeg=Uint8Array.of(0xff,0xd8,1,2,3)
  const tar=writeTar([...sampleMembers({seed:7,jpeg,labels,width:384,height:384,meta:{seed:7,x:'y'}}),
    ...sampleMembers({seed:1000001,jpeg,labels:labels.slice(0,1),width:384,height:384,meta:{seed:1000001}})])
  const s=readSamples(tar)
  assert.deepEqual(s.map(x=>x.key),['00000007','01000001'])
  assert.deepEqual(s[0].meta,{seed:7,x:'y'});assert.deepEqual([...s[0].jpeg],[...jpeg])
  assert.equal(s[0].labels.n,3);assert.equal(s[1].labels.n,1)
  assert.equal(tarHeader('a',1).length,512)
})
