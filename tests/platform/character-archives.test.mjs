import assert from 'node:assert/strict'
import {test} from 'node:test'
import {gzipSync,gunzipSync} from 'node:zlib'
import {SetupError} from '../../services/character-download.mjs'
import {packArchive,repackArchive} from '../../services/character-tools/archive.mjs'
import {pythonFailure,verifiedOutput} from '../../services/character-tools/results.mjs'

test('repacking normalizes the container only and never accepts a substitute model',()=>{
  const raw=Buffer.from('synthetic channel'.repeat(500))
  const other=gzipSync(raw,{level:1})
  assert.equal(repackArchive('Runtime/epic/makeup/CatEye.bin',other),undefined)
  for(const [key,level] of [
    ['Runtime/posing/skin-v1.bin',6],['Runtime/head/conform-v1.bin',2],
    ['Runtime/dna/assembly-v1.bin',7]
  ]){
    const canonical=repackArchive(key,other)
    assert.equal(canonical[9],19)
    assert.deepEqual(canonical,packArchive(raw,level))
    assert.deepEqual(gunzipSync(canonical),raw)
    assert.throws(()=>verifiedOutput(key,other),SetupError)
    assert.throws(()=>verifiedOutput(key,other.subarray(0,14)),SetupError)
  }
  const table=blob=>Buffer.from('export const count=2\nexport const packed="'+blob.toString('base64')+'"\n')
  const solver='Tables/posing/solver-data.js'
  assert.deepEqual(repackArchive(solver,table(other)),table(packArchive(raw,9)))
  assert.throws(()=>verifiedOutput(solver,table(other)),SetupError)
  assert.equal(repackArchive('Runtime/motion/Idle.fmo',other),undefined)
})

test('converter failures report process errors without exposing paths',()=>{
  const error=pythonFailure('Rig and fitting',{code:3,stderr:'File "/private/place/convert.py", line 77\nValueError: secret'})
  assert.ok(error instanceof SetupError)
  assert.match(error.message,/Python exit 3, converter line 77/)
  assert.doesNotMatch(error.message,/private|place|secret/)
})
