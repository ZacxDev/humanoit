import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {gate,bars,format} from '../../scripts/qa/match-eval/gate.mjs'

const reference={faces:{alpha:{dE:2,sha:'aaa1111'},beta:{dE:5,sha:'bbb2222'}}}
const run=(alpha,beta)=>[{key:'alpha',score:{skinRaw:{dE:alpha}}},{key:'beta',score:{skinRaw:{dE:beta}}}]

test('passes when every face is within tol of its best', ()=>{
  const r=gate(reference,run(2.5,4.1),{tol:.5})
  assert.deepEqual(r,{pass:true,checked:2,failures:[],stale:[]})
})

test('fails a face just over tol and names ref, new value and ref sha', ()=>{
  const r=gate(reference,run(2.51,5),{tol:.5})
  assert.equal(r.pass,false)
  assert.deepEqual(r.failures,[{key:'alpha',bar:{dE:2,sha:'aaa1111'},dE:2.51}])
  assert.equal(format(r,.5),'FAIL alpha 2 → 2.51 (ref aaa1111, +0.51 > tol 0.5)\nFAIL: 1/2 faces within tol 0.5 of their best on main')
})

test('tol is read, not a constant', ()=>{
  assert.equal(gate(reference,run(3.2,5),{tol:1.25}).pass,true)
  assert.deepEqual(gate(reference,run(3.2,5),{tol:1.15}).failures.map(f=>f.key),['alpha'])
})

test('a reference face missing from the run fails; an extra run row is ignored', ()=>{
  const r=gate(reference,[{key:'alpha',score:{skinRaw:{dE:2}}},{key:'gamma',score:{skinRaw:{dE:99}}}],{tol:.5})
  assert.equal(r.pass,false)
  assert.deepEqual(r.failures,[{key:'beta',bar:{dE:5,sha:'bbb2222'},dE:null,missing:true}])
  assert.match(format(r,.5),/^FAIL beta 5 → missing from the run \(ref bbb2222\)$/m)
})

test('a row that failed to render (no skinRaw) counts as missing', ()=>{
  const r=gate(reference,[{key:'alpha',score:{}},{key:'beta',score:{skinRaw:{dE:5}}}],{tol:.5})
  assert.deepEqual(r.failures.map(f=>[f.key,f.missing]),[['alpha',true]])
})

test('private rows never count, even under a reference key', ()=>{
  const r=gate(reference,[{key:'alpha',private:true,score:{skinRaw:{dE:2}}},{key:'beta',score:{skinRaw:{dE:5}}}],{tol:.5})
  assert.deepEqual(r.failures.map(f=>f.key),['alpha'])
})

test('an accepted entry resets the bar; entries chain in order', ()=>{
  const accepted=[{face:'alpha',from:2,to:4,pr:'#17',sha:'ccc3333'},{face:'alpha',from:4,to:6,pr:'#18',sha:'ddd4444'}]
  assert.deepEqual(gate(reference,run(6.4,5),{tol:.5,accepted}),{pass:true,checked:2,failures:[],stale:[]})
  const r=gate(reference,run(6.6,5),{tol:.5,accepted})
  assert.deepEqual(r.failures,[{key:'alpha',bar:{dE:6,sha:'ddd4444',pr:'#18'},dE:6.6}])
  assert.equal(format(r,.5).split('\n')[0],'FAIL alpha 6 → 6.6 (ref ddd4444, accepted in PR #18, +0.60 > tol 0.5)')
})

test('a stale accepted entry is reported and does not loosen the bar', ()=>{
  const stale={face:'alpha',from:3,to:9,pr:'#30',sha:'eee5555'}
  const r=gate(reference,run(8,5),{tol:.5,accepted:[stale]})
  assert.deepEqual(r.failures,[{key:'alpha',bar:{dE:2,sha:'aaa1111'},dE:8}])
  assert.deepEqual(r.stale,[stale])
  assert.deepEqual(bars(reference,[{face:'nobody',from:1,to:2}]).stale,[{face:'nobody',from:1,to:2}])
})

// The committed bar: public manifest rows only, and every accepted entry
// applies (none stale) on top of it.
test('committed reference holds public manifest rows and its accepted entries all apply', ()=>{
  const fixture=n=>JSON.parse(readFileSync(new URL('./fixtures/'+n,import.meta.url),'utf8'))
  const manifest=fixture('match-eval-manifest.json'),ref=fixture('match-eval-skin-best.json'),acc=fixture('match-eval-skin-accepted.json')
  const pub=new Set(manifest.images.filter(i=>!i.private).map(i=>i.key))
  assert.equal(Object.keys(ref.faces).length,33)
  assert.deepEqual(Object.keys(ref.faces).filter(k=>!pub.has(k)),[])
  for(const [k,v] of Object.entries(ref.faces))assert.ok(Number.isFinite(v.dE)&&/^[0-9a-f]{7}$/.test(v.sha),k)
  const {bars:b,stale}=bars(ref,acc.accepted)
  assert.deepEqual(stale,[])
  assert.deepEqual([...b].filter(([,v])=>v.pr).map(([k,v])=>[k,v.dE]),
    [['chari-face',3.05],['duddridge',7.84],['horsford',7.18],['jemison-face',5.47],['sotomayor-face',7.22],['teenboy',4.12],['watkins-face',6.41]])
  for(const a of acc.accepted)assert.match(a.reason,/^Accepted as a trade-off measured in the drift diagnosis, not judged good\./)
})
