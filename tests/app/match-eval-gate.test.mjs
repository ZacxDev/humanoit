import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,mkdtempSync,mkdirSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {gate,update,audit,auditChange,runInfo,shaMatches,warnings,format,scoringVersion} from '../../scripts/qa/match-eval/gate.mjs'

const reference={faces:{alpha:{bar:2,sha:'aaa1111',best:2,bestSha:'aaa1111'},beta:{bar:5,sha:'bbb2222',best:3,bestSha:'ccc3333'}}}
const run=(alpha,beta)=>[{key:'alpha',score:{skinRaw:{dE:alpha}}},{key:'beta',score:{skinRaw:{dE:beta}}}]
const tmp=()=>mkdtempSync(join(tmpdir(),'skin-gate-'))

test('passes when every face is within tol of its bar', ()=>{
  assert.deepEqual(gate(reference,run(2.5,4.1),{tol:.5}),{pass:true,checked:2,failures:[]})
})

test('fails a face just over tol and names bar, new value and bar sha', ()=>{
  const r=gate(reference,run(2.51,5),{tol:.5})
  assert.deepEqual(r,{pass:false,checked:2,failures:[{key:'alpha',bar:2,sha:'aaa1111',dE:2.51}]})
  assert.equal(format(r,.5),'FAIL alpha 2 → 2.51 (ref aaa1111, +0.51 > tol 0.5)\nFAIL: 1/2 faces within tol 0.5 of their bar')
})

// biden's bar 1.99 and obama-face's 3.61: in floats 2.49-1.99 and 4.11-3.61 both exceed .5,
// and 3.61+.5 < 4.11, so an unrounded compare passed one and failed the other at exactly bar+tol.
test('exactly bar + tol passes on every face (rounded compare)', ()=>{
  const ref={faces:{biden:{bar:1.99,sha:'cf16d91',best:1.99,bestSha:'cf16d91'},'obama-face':{bar:3.61,sha:'efc1feb',best:3.61,bestSha:'efc1feb'}}}
  const rows=(b,o)=>[{key:'biden',dE:b},{key:'obama-face',dE:o}]
  assert.deepEqual(gate(ref,rows(2.49,4.11),{tol:.5}),{pass:true,checked:2,failures:[]})
  assert.deepEqual(gate(ref,rows(2.5,4.12),{tol:.5}).failures.map(f=>f.key),['biden','obama-face'])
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

const R='ANGLE (NVIDIA Corporation, NVIDIA GeForce RTX 5080/PCIe/SSE2, OpenGL 4.5.0)',refR={...reference,renderer:R}
// audit() sees one snapshot: an old entry still "explains" a bar that was lowered and then
// hand-raised back. Only auditChange (against the base) catches that re-raise.
test('audit: a bar above best needs an accepted entry raising it that far', ()=>{
  assert.deepEqual(audit(refR,[{face:'beta',from:3,to:5,pr:'#1',reason:'trade-off',renderer:R}]),[])
  assert.deepEqual(audit(refR,[{face:'beta',from:3,to:6,pr:'#1',reason:'r',renderer:R}]),[],'one snapshot cannot tell lowered-since from re-raised')
  assert.deepEqual(audit(refR,[]),['beta: bar 5 above best 3 with no accepted entry on this renderer raising it that far'])
  assert.deepEqual(audit(refR,[{face:'beta',from:3,to:4.5,pr:'#1',reason:'r',renderer:R}]),['beta: bar 5 above best 3 with no accepted entry on this renderer raising it that far'])
  assert.deepEqual(audit(refR,[{face:'alpha',from:2,to:4,pr:'#1',reason:'r',renderer:R},{face:'beta',from:3,to:5,pr:'#1',reason:'r',renderer:R}]),[],'history for a recovered face is fine')
})

test('audit: stale or malformed entries and a best above its bar', ()=>{
  const ok={face:'beta',from:3,to:5,pr:'#1',reason:'r',renderer:R}
  assert.deepEqual(audit(refR,[ok,{face:'gone',from:1,to:2,pr:'#2',reason:'r',renderer:R}]),['accepted gone: no such face in the bar file'])
  assert.deepEqual(audit(refR,[ok,{face:'alpha',from:4,to:2,pr:'#2',reason:'r',renderer:R}]),['accepted alpha: 4 → 2 is not a raise'])
  assert.deepEqual(audit(refR,[ok,{face:'alpha',from:2,to:3,pr:'#2',reason:' ',renderer:R}]),['accepted alpha: needs a pr and a reason'])
  assert.deepEqual(audit({renderer:R,faces:{alpha:{bar:2,sha:'aaa1111',best:2.5,bestSha:'aaa1111'}}},[]),['alpha: best 2.5 above bar 2'])
})

test('auditChange: removed face, raised best, re-raise without a new entry, deleted entry', ()=>{
  const old={face:'watkins-face',from:1.84,to:6.41,pr:'#18',reason:'r'}
  const base={faces:{biden:{bar:1.99,sha:'cf16d91',best:1.99,bestSha:'cf16d91'},'watkins-face':{bar:2,sha:'abc1234',best:1.84,bestSha:'bb60c26'}}}
  const head=faces=>({faces:{...base.faces,...faces}})
  assert.deepEqual(auditChange(base,head({}),[old],[old]),[])
  assert.deepEqual(auditChange(base,{faces:{biden:base.faces.biden}},[old],[old]),['watkins-face: removed from the bar file'])
  assert.deepEqual(auditChange(base,head({biden:{bar:5.76,sha:'160c53c',best:5.76,bestSha:'160c53c'}}),[old],[old]),
    ['biden: best raised 1.99 → 5.76','biden: bar raised 1.99 → 5.76 with no new accepted entry to 5.76'])
  // watkins was ratcheted to 2.0; raising it back to 6.41 under the old #18 entry is not allowed.
  const reraised=head({'watkins-face':{bar:6.41,sha:'efc1feb',best:1.84,bestSha:'bb60c26'}})
  assert.deepEqual(audit({...reraised,renderer:R},[{...old,renderer:R}]),[],'the snapshot audit passes it')
  assert.deepEqual(auditChange(base,reraised,[old],[old]),['watkins-face: bar raised 2 → 6.41 with no new accepted entry to 6.41'])
  const fresh={face:'watkins-face',from:2,to:6.41,pr:'#30',reason:'r'}
  assert.deepEqual(auditChange(base,reraised,[old],[old,fresh]),[])
  assert.deepEqual(auditChange(base,reraised,[old],[old,{...fresh,to:6.5}]),['watkins-face: bar raised 2 → 6.41 with no new accepted entry to 6.41'])
  assert.deepEqual(auditChange(base,head({}),[old],[]),['accepted watkins-face 1.84 → 6.41 removed or edited'])
})

test('run info: meta.json, else the report.md title; sha match and warnings', async ()=>{
  const dir=tmp()
  try{
    writeFileSync(join(dir,'report.md'),'# Photo match evaluation · r4-989c745\n\nErrors: ...\n')
    const old=await runInfo(dir)
    assert.deepEqual(old,{label:'r4-989c745',sha:null,dirty:null,overrides:null,meta:false})
    assert.equal(shaMatches(old,'989c745'),true)
    assert.equal(shaMatches(old,'989c745abcdef'),true)
    assert.equal(shaMatches(old,'6834546'),false)
    assert.deepEqual(warnings(old),['WARNING run has no meta.json (made before run.mjs recorded it): overrides and dirty tree unknown'])
    writeFileSync(join(dir,'meta.json'),JSON.stringify({label:'sweep-x',sha:'160c53c',dirty:['src/app/x.js'],overrides:[{file:'/src/a.js',from:'A=1',to:'A=2'}]}))
    const meta=await runInfo(dir)
    assert.equal(meta.label,'sweep-x')
    assert.equal(shaMatches(meta,'160c53c'),true)
    assert.equal(shaMatches(meta,'989c745'),false,'meta sha wins over a sha-looking label')
    assert.deepEqual(warnings(meta),["WARNING run used --overrides (a sweep, not the committed code): /src/a.js 'A=1'→'A=2'",
      'WARNING run was made on a dirty tree: src/app/x.js'])
  }finally{rmSync(dir,{recursive:true,force:true})}
})

// The CLI on a synthetic run dir (skinRaw.dE = |render L - photo L|).
function cliFixture(meta,values,refExtra={}){
  const dir=tmp(),runDir=join(dir,'run'),ref=join(dir,'best.json')
  mkdirSync(runDir)
  const p=Array.from({length:478},()=>({x:0,y:0,confidence:1}))
  for(const [key,dE] of Object.entries(values))
    writeFileSync(join(runDir,key+'.json'),JSON.stringify({image:{key,expect:{region:'face'}},found:{face:{}},photo:{points:p,skinRaw:[60,10,15]},render:{points:p,skin:[60+dE,10,15]}}))
  writeFileSync(join(runDir,'meta.json'),JSON.stringify(meta))
  writeFileSync(ref,JSON.stringify({...reference,...refExtra,scoring:scoringVersion()}))
  const cli=(...a)=>spawnSync(process.execPath,['scripts/qa/match-eval/gate.mjs',runDir,'--gate',ref,'--tol','0.5',...a],{encoding:'utf8'})
  return {dir,ref,cli,faces:()=>JSON.parse(readFileSync(ref,'utf8')).faces}
}
const clean={label:'abcdef1',sha:'abcdef1',dirty:[],overrides:[]}

test('cli: --update lowers bars only on a passing run at the run sha', ()=>{
  const f=cliFixture(clean,{alpha:2,beta:3})
  try{
    const r=f.cli('--update','--sha','abcdef1234')
    assert.equal(r.status,0)
    assert.equal(r.stdout,'run: abcdef1\npass: 2/2 faces within tol 0.5 of their bar\nlowered beta 5 → 3 (sha abcdef1)\n')
    assert.deepEqual(f.faces(),{alpha:{bar:2,sha:'aaa1111',best:2,bestSha:'aaa1111'},beta:{bar:3,sha:'abcdef1',best:3,bestSha:'ccc3333'}})
  }finally{rmSync(f.dir,{recursive:true,force:true})}
})

test('cli: a failing run lowers nothing; exit 1', ()=>{
  const f=cliFixture(clean,{alpha:4,beta:3})
  try{
    const r=f.cli('--update','--sha','abcdef1')
    assert.equal(r.status,1)
    assert.equal(r.stdout,'run: abcdef1\nFAIL alpha 2 → 4 (ref aaa1111, +2.00 > tol 0.5)\nFAIL: 1/2 faces within tol 0.5 of their bar\n--update: the gate failed, no bar lowered\n')
    assert.deepEqual(f.faces(),reference.faces)
  }finally{rmSync(f.dir,{recursive:true,force:true})}
})

test('cli: --update refuses a wrong sha, a sweep, a missing --sha; the gate refuses another scoring version', ()=>{
  const f=cliFixture(clean,{alpha:2,beta:3})
  try{
    const r=f.cli('--update','--sha','1234567')
    assert.equal(r.status,2)
    assert.match(r.stderr,/^--update refused: --sha 1234567 is not the run's sha \(run: abcdef1\)/)
    assert.equal(f.cli('--update').status,2)
    assert.deepEqual(f.faces(),reference.faces)
    writeFileSync(f.ref,JSON.stringify({...reference,scoring:'000000000000'}))
    const s=f.cli()
    assert.equal(s.status,2)
    assert.match(s.stderr,/^scoring changed: .* measured with scoring 000000000000, this code is [0-9a-f]{12}\./)
  }finally{rmSync(f.dir,{recursive:true,force:true})}
  const g=cliFixture({...clean,overrides:[{file:'/src/a.js',from:'A=1',to:'A=2'}]},{alpha:2,beta:3})
  try{
    const r=g.cli('--update','--sha','abcdef1')
    assert.equal(r.status,2)
    assert.match(r.stdout,/^WARNING run used --overrides/m)
    assert.match(r.stderr,/^--update refused: the run used --overrides or a dirty tree/)
    assert.deepEqual(g.faces(),reference.faces)
  }finally{rmSync(g.dir,{recursive:true,force:true})}
})

// Renderer: the bars are only valid on the renderer they were measured on.
const SW='ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)'

test('audit: an entry measured on another renderer explains nothing; an entry needs its renderer', ()=>{
  assert.deepEqual(audit(refR,[{face:'beta',from:3,to:5,pr:'#1',reason:'r',renderer:SW}]),
    ['beta: bar 5 above best 3 with no accepted entry on this renderer raising it that far'])
  assert.deepEqual(audit(refR,[{face:'beta',from:3,to:5,pr:'#1',reason:'r'}]),
    ['beta: bar 5 above best 3 with no accepted entry on this renderer raising it that far','accepted beta: needs the renderer it was measured on'])
})

test('auditChange: a renderer re-baseline resets every face from one run and keeps the record', ()=>{
  const old={face:'beta',from:3,to:5,pr:'#18',reason:'trade-off'}
  const base={renderer:SW,faces:{alpha:{bar:2,sha:'aaa1111',best:1.5,bestSha:'bbb2222'},beta:{bar:5,sha:'ccc3333',best:3,bestSha:'ccc3333'}}}
  const at={baseSha:'9d7450b1e2d3c4b5a6978877665544332211aabb'}
  const rb={renderer:R,sha:'9d7450b',reason:'renderer re-baseline (GPU/OpenGL), no code change'}
  const fresh=(a,b)=>({alpha:{bar:a,sha:'9d7450b',best:a,bestSha:'9d7450b'},beta:{bar:b,sha:'9d7450b',best:b,bestSha:'9d7450b'}})
  const head={renderer:R,rebaseline:rb,faces:fresh(2.74,4.1)}
  // alpha's bar and best go UP (2 → 2.74, best 1.5 → 2.74) with no accepted entry: allowed only here.
  assert.deepEqual(auditChange(base,head,[old],[{...old,renderer:SW}],at),[])
  assert.deepEqual(auditChange(base,{...head,rebaseline:undefined},[old],[old],at),
    [`renderer changed (${SW} → ${R}) without a rebaseline record {renderer, sha, reason} for the new renderer`])
  assert.deepEqual(auditChange(base,{...head,rebaseline:{...rb,reason:' '}},[old],[old],at),
    [`renderer changed (${SW} → ${R}) without a rebaseline record {renderer, sha, reason} for the new renderer`])
  assert.deepEqual(auditChange(base,{...head,rebaseline:{...rb,renderer:SW}},[old],[old],at),
    [`renderer changed (${SW} → ${R}) without a rebaseline record {renderer, sha, reason} for the new renderer`])
  assert.deepEqual(auditChange(base,{...head,faces:{...head.faces,alpha:{bar:2.74,sha:'9d7450b',best:1.5,bestSha:'bbb2222'}}},[old],[old],at),
    ['alpha: a re-baseline sets bar = best from the one run at 9d7450b, got bar 2.74@9d7450b best 1.5@bbb2222'])
  assert.deepEqual(auditChange(base,{...head,faces:{...head.faces,beta:{bar:4.1,sha:'1234567',best:4.1,bestSha:'1234567'}}},[old],[old],at),
    ['beta: a re-baseline sets bar = best from the one run at 9d7450b, got bar 4.1@1234567 best 4.1@1234567'])
  // Each part of "from the one run" on its own: bar ≠ best, then only sha, then only bestSha off the run.
  const one=beta=>auditChange(base,{...head,faces:{...head.faces,beta}},[old],[old],at)
  assert.deepEqual(one({bar:4.1,sha:'9d7450b',best:3.9,bestSha:'9d7450b'}),
    ['beta: a re-baseline sets bar = best from the one run at 9d7450b, got bar 4.1@9d7450b best 3.9@9d7450b'])
  assert.deepEqual(one({bar:4.1,sha:'7654321',best:4.1,bestSha:'9d7450b'}),
    ['beta: a re-baseline sets bar = best from the one run at 9d7450b, got bar 4.1@7654321 best 4.1@9d7450b'])
  assert.deepEqual(one({bar:4.1,sha:'9d7450b',best:4.1,bestSha:'7654321'}),
    ['beta: a re-baseline sets bar = best from the one run at 9d7450b, got bar 4.1@9d7450b best 4.1@7654321'])
  assert.deepEqual(auditChange(base,{...head,faces:{alpha:head.faces.alpha}},[old],[old],at),['beta: removed from the bar file'])
  // The record survives: fields may be added, none changed or dropped.
  assert.deepEqual(auditChange(base,head,[old],[{...old,renderer:SW,reason:'edited'}],at),['accepted beta 3 → 5 removed or edited'])
  assert.deepEqual(auditChange(base,head,[old],[],at),['accepted beta 3 → 5 removed or edited'])
  // Same renderer on both sides: the ordinary rules, so the same raise is refused.
  assert.deepEqual(auditChange({...base,renderer:R},head,[old],[old],at),
    ['alpha: best raised 1.5 → 2.74','alpha: bar raised 2 → 2.74 with no new accepted entry to 2.74','beta: best raised 3 → 4.1'])
})

// Audit F1: an old entry that only GAINS a field is kept, so it must not also count as new and
// license re-raising a bar that was ratcheted down after it.
test('auditChange: an old entry with an added field is not a new entry (no re-raise through it)', ()=>{
  const old={face:'watkins-face',from:1.84,to:6.41,pr:'#18',reason:'r',renderer:R}
  const base={renderer:R,faces:{'watkins-face':{bar:2,sha:'abc1234',best:1.84,bestSha:'bb60c26'}}}
  const reraised={renderer:R,faces:{'watkins-face':{bar:6.41,sha:'efc1feb',best:1.84,bestSha:'bb60c26'}}}
  assert.deepEqual(auditChange(base,reraised,[old],[{...old,note:'annotated'}]),
    ['watkins-face: bar raised 2 → 6.41 with no new accepted entry to 6.41'])
})

// Audit F2: a re-baseline needs evidence. The attack: flip the renderer, reuse an old rebaseline
// sha, set every bar to 99. A re-baseline is a new record, measured at the commit it lands on.
test('auditChange: a re-baseline must be a new record at the base commit', ()=>{
  const rbOld={renderer:R,sha:'9d7450b',reason:'renderer re-baseline (GPU/OpenGL), no code change'}
  const base={renderer:R,rebaseline:rbOld,faces:{alpha:{bar:2.74,sha:'9d7450b',best:2.74,bestSha:'9d7450b'},beta:{bar:4.1,sha:'9d7450b',best:4.1,bestSha:'9d7450b'}}}
  const nines={alpha:{bar:99,sha:'9d7450b',best:99,bestSha:'9d7450b'},beta:{bar:99,sha:'9d7450b',best:99,bestSha:'9d7450b'}}
  const attack={renderer:SW,rebaseline:{...rbOld,renderer:SW},faces:nines}
  const later='4f00ba1c0ffee0000000000000000000000000000'
  assert.deepEqual(auditChange(base,attack,[],[],{baseSha:later}),
    ['rebaseline.sha 9d7450b is not the base commit 4f00ba1: a re-baseline is measured at the commit it lands on'])
  // An unchanged record is no new measurement, even at its own commit.
  const sameRecord={...base,renderer:'other',faces:nines}
  assert.deepEqual(auditChange({...base,renderer:SW,rebaseline:{...rbOld,renderer:'other'}},{...sameRecord,rebaseline:{...rbOld,renderer:'other'}},[],[],{baseSha:'9d7450b0000'}),
    ['rebaseline record unchanged from the base: a re-baseline must record a new measurement'])
  // No base commit to check against: refused, never assumed.
  assert.deepEqual(auditChange(base,attack,[],[]),['a re-baseline needs the base commit to check rebaseline.sha against'])
  // The real thing: a new record at the base commit.
  const rbNew={renderer:SW,sha:'4f00ba1',reason:'renderer re-baseline (SwiftShader), no code change'}
  const ok={renderer:SW,rebaseline:rbNew,faces:{alpha:{bar:3,sha:'4f00ba1',best:3,bestSha:'4f00ba1'},beta:{bar:5,sha:'4f00ba1',best:5,bestSha:'4f00ba1'}}}
  assert.deepEqual(auditChange(base,ok,[],[],{baseSha:later}),[])
})

test('cli: the gate refuses a run on another renderer than its bars (exit 2); there is no override', ()=>{
  const f=cliFixture({...clean,renderer:SW},{alpha:2,beta:3},{renderer:R})
  try{
    const refused=`refused: the bars in ${f.ref} and this run were measured on different WebGL renderers: '${R}' vs '${SW}'. `+
      'Run the eval on the bars\' renderer, or re-baseline the bars (README.md).\n'
    const r=f.cli()
    assert.equal(r.status,2)
    assert.equal(r.stdout,'')
    assert.equal(r.stderr,refused)
    const forced=f.cli('--allow-renderer-mismatch')
    assert.equal(forced.status,2,'the old override flag is now an unknown option')
    assert.equal(forced.stdout,'')
    const upd=f.cli('--update','--sha','abcdef1')
    assert.equal(upd.status,2)
    assert.equal(upd.stderr,refused)
    assert.deepEqual(f.faces(),reference.faces)
  }finally{rmSync(f.dir,{recursive:true,force:true})}
  const g=cliFixture({...clean,renderer:R},{alpha:2,beta:3},{renderer:R})
  try{
    const r=g.cli()
    assert.equal(r.status,0)
    assert.equal(r.stdout,'run: abcdef1\npass: 2/2 faces within tol 0.5 of their bar\n')
  }finally{rmSync(g.dir,{recursive:true,force:true})}
  const h=cliFixture(clean,{alpha:2,beta:3},{renderer:R})
  try{
    const r=h.cli()
    assert.equal(r.status,2,'a run with no recorded renderer is not shown to match the bars')
    assert.match(r.stderr,/^refused: .* '.*OpenGL 4\.5\.0\)' vs 'unknown \(no renderer in meta\.json\)'/)
  }finally{rmSync(h.dir,{recursive:true,force:true})}
})

// The committed bar file and record: public manifest rows only, sha format,
// every raised bar explained, nothing stale, and the scoring version current.
const fixture=n=>JSON.parse(readFileSync(new URL('./fixtures/'+n,import.meta.url),'utf8'))
test('committed bar file and accepted record are consistent', ()=>{
  const manifest=fixture('match-eval-manifest.json'),ref=fixture('match-eval-skin-best.json'),acc=fixture('match-eval-skin-accepted.json')
  const pub=new Set(manifest.images.filter(i=>!i.private).map(i=>i.key))
  assert.ok(Object.keys(ref.faces).length>0)
  assert.deepEqual(Object.keys(ref.faces).filter(k=>!pub.has(k)),[])
  for(const [k,f] of Object.entries(ref.faces))
    assert.ok(Number.isFinite(f.bar)&&Number.isFinite(f.best)&&/^[0-9a-f]{7}$/.test(f.sha)&&/^[0-9a-f]{7}$/.test(f.bestSha),k)
  assert.deepEqual(audit(ref,acc.accepted),[])
  assert.equal(ref.scoring,scoringVersion(),'scoring code changed: re-measure the bars on main')
})

// The committed files against the base this branch will merge into.
// MATCH_EVAL_BASE_REF names it; else the merge-base with fork/main or origin/main.
test('committed bar file against its base: nothing removed, no best raised, raises recorded', t=>{
  const root=fileURLToPath(new URL('../..',import.meta.url)),git=(...a)=>spawnSync('git',['-C',root,...a],{encoding:'utf8'})
  let base=process.env.MATCH_EVAL_BASE_REF
  if(!base){
    const remote=['fork/main','origin/main'].find(r=>git('rev-parse','--verify','--quiet',r+'^{commit}').status===0)
    const mb=remote&&git('merge-base','HEAD',remote)
    if(!mb||mb.status){
      const why=`SKIPPED (not a pass): no base for the bar-file diff (${remote?'no merge-base with '+remote:'neither fork/main nor origin/main exists'}); set MATCH_EVAL_BASE_REF`
      console.error(why);t.skip(why);return
    }
    base=mb.stdout.trim()
  }
  assert.equal(git('rev-parse','--verify','--quiet',base+'^{commit}').status,0,`MATCH_EVAL_BASE_REF ${base} is not a commit`)
  const show=p=>{const r=git('show',`${base}:tests/app/fixtures/${p}`);return r.status?null:JSON.parse(r.stdout)}
  const before=show('match-eval-skin-best.json')
  if(!before){const why=`SKIPPED: match-eval-skin-best.json is not at base ${base.slice(0,7)} (this change adds it)`;console.error(why);t.skip(why);return}
  const baseSha=git('rev-parse',base+'^{commit}').stdout.trim()
  assert.deepEqual(auditChange(before,fixture('match-eval-skin-best.json'),show('match-eval-skin-accepted.json')?.accepted??[],fixture('match-eval-skin-accepted.json').accepted,{baseSha}),[])
})
