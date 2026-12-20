import assert from 'node:assert/strict'
import test from 'node:test'
import {readMarks} from '../../src/precision/solve/marks.js'
import {anchors} from '../../src/precision/solve/surface.js'

const marks=Object.fromEntries(anchors.map(([id],i)=>[id,[i*100,260]]))
const mesh={sha256:'a'.repeat(64),turn:90}

test('reuse the seven marks of a matching scan without changing the report',()=>{
  const copy=readMarks({...mesh,marks,history:[]},mesh)
  assert.deepEqual(copy,marks)
  copy[825][0]=55
  assert.equal(marks[825][0],0)
  assert.deepEqual(readMarks({marks},{turn:0}),marks)
})
test('reject wrong file, rotation and malformed landmarks',()=>{
  assert.throws(()=>readMarks({...mesh,marks,sha256:'b'.repeat(64)},mesh),/mesh/)
  assert.throws(()=>readMarks({...mesh,marks,turn:180},mesh),/orientation/)
  assert.throws(()=>readMarks({marks},mesh),/orientation/)
  for(const point of [null,[],[1,2,3],[0,900],[-1,34],[1,Infinity],['1',23]]){
    assert.throws(()=>readMarks({...mesh,marks:{...marks,825:point}},mesh),/Invalid mark/)
  }
  assert.throws(()=>readMarks({...mesh,marks:{...marks,900:[]}},mesh),/seven/)
})
