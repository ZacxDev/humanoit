// tests/setup/bounded-assert.mjs keeps assert's rules and only drops the diff
// for values holding more than MAX_ELEMENTS array elements.
import assert from 'node:assert/strict'
import legacy from 'node:assert'
import {test} from 'node:test'
import {MAX_ELEMENTS,elements} from '../setup/bounded-assert.mjs'

const photo=(fill=0)=>({width:40,height:40,data:new Uint8ClampedArray(40*40*4).fill(fill)})
const skipped=/failed on values holding over 2048 array elements \(diff skipped/

test('elements counts array and typed-array elements through objects, once each',()=>{
  const p=photo()
  assert.equal(MAX_ELEMENTS,2048)
  assert.equal(elements(7),0)
  assert.equal(elements({a:[1,2,3],b:{c:new Float32Array(5)}}),8)
  assert.equal(elements({a:p.data,b:p.data}),6400)
  const loop={list:[1,2]};loop.self=loop
  assert.equal(elements(loop),2)
})

test('large values: same verdicts as assert, short failures',()=>{
  const a=photo()
  for(const pass of [()=>assert.equal(a,a),()=>assert.deepEqual(photo(),photo()),()=>assert.notEqual(photo(),photo()),
    ()=>assert.notDeepEqual(photo(),photo(1)),()=>legacy.deepEqual(photo(),photo()),()=>legacy.strictEqual(a,a)])pass()
  for(const fail of [()=>assert.equal(photo(),photo()),()=>assert.deepEqual(photo(),photo(1)),()=>assert.notDeepEqual(photo(),photo()),
    ()=>assert.notEqual(a,a),()=>legacy.deepStrictEqual(photo(),photo(1)),()=>legacy.deepEqual(photo(),photo(1))]){
    assert.throws(fail,e=>e.code==='ERR_ASSERTION'&&skipped.test(e.message)&&e.message.length<200)
  }
  assert.throws(()=>assert.equal(photo(),photo(),'mine'),{message:'mine'})
})

test('small values keep assert\'s own message and diff',()=>{
  assert.throws(()=>assert.deepEqual({a:[1,2]},{a:[1,3]}),e=>/Expected values to be strictly deep-equal/.test(e.message)&&!skipped.test(e.message))
})
