// Preloaded by the test scripts (--import). A failing strict equality
// assertion on a value holding a pixel buffer builds its error diff by printing
// every element on its own line and running a Myers diff over the two
// printouts, which keeps a copy of an Int32Array the size of both printouts per
// edit step. For one 200x200 RGBA photo that passed 2 GiB in about 1 s. It is
// not held back by --max-old-space-size (the arrays live outside the V8 heap),
// by --test-timeout (the diff blocks the event loop) or by passing a message
// (strictEqual and deepStrictEqual append the diff to it). A test once grew to
// 20 GiB that way (muster task 1405).
//
// So when the compared values hold more than MAX_ELEMENTS array elements, the
// strict assertions compare with the same rule (Object.is, isDeepStrictEqual)
// and fail with a short message and no diff; the loose ones (no diff with a
// message) get a message. Small values go through assert unchanged.
// partialDeepStrictEqual is not covered.
import {createRequire,syncBuiltinESMExports} from 'node:module'
import {isDeepStrictEqual} from 'node:util'

export const MAX_ELEMENTS=2048
const require=createRequire(import.meta.url)
const assert=require('node:assert')

// Array and typed-array elements reachable from v, counted until over limit.
export function elements(v,limit=MAX_ELEMENTS,seen=new Set()){
  if(v===null||typeof v!=='object'||seen.has(v))return 0
  seen.add(v)
  if(ArrayBuffer.isView(v))return v.length??v.byteLength
  if(v instanceof ArrayBuffer)return v.byteLength
  let n=Array.isArray(v)?v.length:0
  for(const k of Object.keys(v)){
    if(n>limit)break
    n+=elements(v[k],limit-n,seen)
  }
  return n
}
const summary=v=>v===null||typeof v!=='object'?v:
  `${v.constructor?.name??'Object'} {${Object.keys(v).slice(0,12).map(k=>k+': '+(ArrayBuffer.isView(v[k])?`${v[k].constructor.name}(${v[k].length})`:
    v[k]!==null&&typeof v[k]==='object'?(Array.isArray(v[k])?`Array(${v[k].length})`:'{…}'):String(v[k]))).join(', ')}}`

// [method, same() for the strict family or null for loose, passes when same]
const strict=[['strictEqual',Object.is,true],['notStrictEqual',Object.is,false],
  ['deepStrictEqual',isDeepStrictEqual,true],['notDeepStrictEqual',isDeepStrictEqual,false]]
const loose=['equal','notEqual','deepEqual','notDeepEqual']
const table=[
  [assert,[...strict,...loose.map(m=>[m,null])]],
  // assert/strict: equal is strictEqual, deepEqual is deepStrictEqual, ...
  [assert.strict,[...strict,['equal',Object.is,true],['notEqual',Object.is,false],
    ['deepEqual',isDeepStrictEqual,true],['notDeepEqual',isDeepStrictEqual,false]]]
]

for(const [target,methods] of table){
  for(const [name,same,want] of methods){
    const original=target[name]
    if(typeof original!=='function'||original.bounded)continue
    const bounded=function(actual,expected,message){
      if(elements(actual)+elements(expected)<=MAX_ELEMENTS)return original.call(this,actual,expected,message)
      const text=`assert.${name} failed on values holding over ${MAX_ELEMENTS} array elements (diff skipped: see tests/setup/bounded-assert.mjs)`
      if(!same)return original.call(this,actual,expected,message??text)
      if(same(actual,expected)===want)return
      if(message instanceof Error)throw message
      throw new assert.AssertionError({message:message??text,operator:name+' (bounded)',
        actual:summary(actual),expected:summary(expected),stackStartFn:bounded})
    }
    bounded.bounded=true
    target[name]=bounded
  }
}
syncBuiltinESMExports()
