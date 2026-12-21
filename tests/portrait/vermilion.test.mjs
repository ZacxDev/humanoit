import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {resolveAsset} from '../../services/epic-paths.mjs'
import {readEpic} from '../../src/epic/archive.js'
import {lipField} from '../../src/portrait/vermilion.js'
import {profile} from '../../src/precision/kernel.js'
import {applyFace,faceDocument} from '../../src/precision/document.js'

test('lip coordinates cover the seam, follow each rim and exclude the body',async()=>{
  const {anchor}=await readEpic({bytes:readFileSync(resolveAsset('public/epic/form-v1.bin'))})
  const band=lipField({anchor,engine:'epic'})
  assert.equal(band.count,anchor.length/3)
  assert.ok(band.array.every(Number.isFinite))
  assert.ok(band.getX(12691)>6)
  assert.ok(Math.abs(band.getY(12691))<.02)
  for(const [id,sign] of [[12104,1],[2878,-1]]){
    assert.ok(Math.abs(band.getX(id))<.01)
    assert.ok(Math.abs(band.getY(id)-sign)<.01)
  }
  for(let i=24049;i<band.count;i++)assert.equal(band.getX(i),-24)
})

test('diffusion conserves constant colour and has no directional bias',()=>{
  assert.equal(profile.length,17)
  for(let c=0;c<3;c++){
    assert.ok(Math.abs(profile.reduce((a,x)=>a+x[c],0)-1)<.00001)
    assert.ok(Math.abs(profile.reduce((a,x)=>a+x[c]*x[3],0))<.00001)
  }
})

test('appearance edits survive a face transfer without replacing the destination look',()=>{
  const edits={lipFeather:0,lipFine:28,lipCorners:88,lipBounce:72,browLength:69,browSoftness:74}
  const doc=faceDocument({},edits)
  assert.equal(doc.look.hair,'none')
  const keep={hair:'bun',skin:'#efdbda',light:'sand',frame:.3}
  const s={look:{...keep}}
  applyFace(s,doc)
  for(const [key,value] of Object.entries({...keep,...edits}))assert.equal(s.look[key],value)
})
