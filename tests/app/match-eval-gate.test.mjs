import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,mkdtempSync,mkdirSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {gate,update,audit,format} from '../../scripts/qa/match-eval/gate.mjs'

const reference={faces:{alpha:{bar:2,sha:'aaa1111',best:2,bestSha:'aaa1111'},beta:{bar:5,sha:'bbb2222',best:3,bestSha:'ccc3333'}}}
const run=(alpha,beta)=>[{key:'alpha',score:{skinRaw:{dE:alpha}}},{key:'beta',score:{skinRaw:{dE:beta}}}]

test('passes when every face is within tol of its bar', ()=>{
  assert.deepEqual(gate(reference,run(2.5,4.1),{tol:.5}),{pass:true,checked:2,failures:[]})
})

test('fails a face just over tol and names bar, new value and bar sha', ()=>{
  const r=gate(reference,run(2.51,5),{tol:.5})
  assert.deepEqual(r,{pass:false,checked:2,failures:[{key:'alpha',bar:2,sha:'aaa1111',dE:2.51}]})
  assert.equal(format(r,.5),'FAIL alpha 2 → 2.51 (ref aaa1111, +0.51 > tol 0.5)\nFAIL: 1/2 faces within tol 0.5 of their bar')
})

test('the bar is the gate, not the historical best', ()=>{
  // beta's best is 3 but its bar is 5: 5.4 passes, 5.6 fails.
  assert.equal(gate(reference,run(2,5.4),{tol:.5}).pass,true)
  assert.deepEqual(gate(reference,run(2,5.6),{tol:.5}).failures.map(f=>f.key),['beta'])
})

test('tol is read, not a constant', ()=>{
  assert.equal(gate(reference,run(3.2,5),{tol:1.25}).pass,true)
  assert.deepEqual(gate(reference,run(3.2,5),{tol:1.15}).failures.map(f=>f.key),['alpha'])
})

test('a face missing from the run fails; an extra run row is ignored', ()=>{
  const r=gate(reference,[{key:'alpha',score:{skinRaw:{dE:2}}},{key:'gamma',score:{skinRaw:{dE:99}}}],{tol:.5})
  assert.deepEqual(r.failures,[{key:'beta',bar:5,sha:'bbb2222',dE:null,missing:true}])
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

test('update lowers only the bars the run beats, never raises one', ()=>{
  const {reference:next,lowered}=update(reference,run(2.7,4.2),'fff6666')
  assert.deepEqual(lowered,[{key:'beta',from:5,to:4.2}])
  assert.deepEqual(next.faces,{alpha:{bar:2,sha:'aaa1111',best:2,bestSha:'aaa1111'},beta:{bar:4.2,sha:'fff6666',best:3,bestSha:'ccc3333'}})
  assert.deepEqual(reference.faces.beta,{bar:5,sha:'bbb2222',best:3,bestSha:'ccc3333'},'input untouched')
})

test('update below the historical best moves the best too; an equal value or a missing row changes nothing', ()=>{
  assert.deepEqual(update(reference,run(1.5,null),'fff6666').reference.faces,
    {alpha:{bar:1.5,sha:'fff6666',best:1.5,bestSha:'fff6666'},beta:{bar:5,sha:'bbb2222',best:3,bestSha:'ccc3333'}})
  assert.deepEqual(update(reference,run(2,5),'fff6666').lowered,[])
})

test('audit: a bar above best needs an accepted entry raising it that far', ()=>{
  assert.deepEqual(audit(reference,[{face:'beta',from:3,to:5,pr:'#1',reason:'trade-off'}]),[])
  assert.deepEqual(audit(reference,[{face:'beta',from:3,to:6,pr:'#1',reason:'r'}]),[],'lowered since: still explained')
  assert.deepEqual(audit(reference,[]),['beta: bar 5 above best 3 with no accepted entry raising it that far'])
  assert.deepEqual(audit(reference,[{face:'beta',from:3,to:4.5,pr:'#1',reason:'r'}]),['beta: bar 5 above best 3 with no accepted entry raising it that far'])
  assert.deepEqual(audit(reference,[{face:'alpha',from:2,to:4,pr:'#1',reason:'r'},{face:'beta',from:3,to:5,pr:'#1',reason:'r'}]),[],'history for a recovered face is fine')
})

test('audit: stale or malformed entries and a best above its bar', ()=>{
  const ok={face:'beta',from:3,to:5,pr:'#1',reason:'r'}
  assert.deepEqual(audit(reference,[ok,{face:'gone',from:1,to:2,pr:'#2',reason:'r'}]),['accepted gone: no such face in the bar file'])
  assert.deepEqual(audit(reference,[ok,{face:'alpha',from:4,to:2,pr:'#2',reason:'r'}]),['accepted alpha: 4 → 2 is not a raise'])
  assert.deepEqual(audit(reference,[ok,{face:'alpha',from:2,to:3,pr:'#2',reason:' '}]),['accepted alpha: needs a pr and a reason'])
  assert.deepEqual(audit({faces:{alpha:{bar:2,sha:'aaa1111',best:2.5,bestSha:'aaa1111'}}},[]),['alpha: best 2.5 above bar 2'])
})

// The CLI on a synthetic run dir: --update writes the lowered bar to disk and the exit code is the gate's.
test('cli: --update writes a lowered bar; exit 1 on a regression, 2 without --sha', ()=>{
  const dir=mkdtempSync(join(tmpdir(),'skin-gate-')),runDir=join(dir,'run'),ref=join(dir,'best.json')
  try{
    mkdirSync(runDir)
    const p=Array.from({length:478},()=>({x:0,y:0,confidence:1}))
    // skinRaw.dE = |render - photo| = alpha 4, beta 3
    for(const [key,L] of [['alpha',64],['beta',63]])
      writeFileSync(join(runDir,key+'.json'),JSON.stringify({image:{key,expect:{region:'face'}},found:{face:{}},photo:{points:p,skinRaw:[60,10,15]},render:{points:p,skin:[L,10,15]}}))
    writeFileSync(ref,JSON.stringify(reference))
    const cli=(...a)=>spawnSync(process.execPath,['scripts/qa/match-eval/gate.mjs',runDir,'--gate',ref,'--tol','0.5',...a],{encoding:'utf8'})
    assert.equal(cli('--update').status,2)
    const r=cli('--update','--sha','abcdef1234')
    assert.equal(r.status,1)
    assert.equal(r.stdout,'FAIL alpha 2 → 4 (ref aaa1111, +2.00 > tol 0.5)\nFAIL: 1/2 faces within tol 0.5 of their bar\nlowered beta 5 → 3 (sha abcdef1)\n')
    assert.deepEqual(JSON.parse(readFileSync(ref,'utf8')).faces,
      {alpha:{bar:2,sha:'aaa1111',best:2,bestSha:'aaa1111'},beta:{bar:3,sha:'abcdef1',best:3,bestSha:'ccc3333'}})
    assert.equal(cli().status,1,'without --update the file is only read')
  }finally{rmSync(dir,{recursive:true,force:true})}
})

// The committed bar file and record: public manifest rows only, sha format,
// every raised bar explained, nothing stale.
test('committed bar file and accepted record are consistent', ()=>{
  const fixture=n=>JSON.parse(readFileSync(new URL('./fixtures/'+n,import.meta.url),'utf8'))
  const manifest=fixture('match-eval-manifest.json'),ref=fixture('match-eval-skin-best.json'),acc=fixture('match-eval-skin-accepted.json')
  const pub=new Set(manifest.images.filter(i=>!i.private).map(i=>i.key))
  assert.ok(Object.keys(ref.faces).length>0)
  assert.deepEqual(Object.keys(ref.faces).filter(k=>!pub.has(k)),[])
  for(const [k,f] of Object.entries(ref.faces))
    assert.ok(Number.isFinite(f.bar)&&Number.isFinite(f.best)&&/^[0-9a-f]{7}$/.test(f.sha)&&/^[0-9a-f]{7}$/.test(f.bestSha),k)
  assert.deepEqual(audit(ref,acc.accepted),[])
})
