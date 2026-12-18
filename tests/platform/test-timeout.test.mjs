// The repo's test scripts must stop a test that runs away instead of letting
// it sit for hours. In muster task 1405 a test that failed one strict equality
// assertion on a photo object ran 4 h and grew to 20 GiB: assert built an
// unbounded error diff of the pixel buffer, and node --test, with no
// timeout, waited.
//
// Three guards, each in both scripts:
// --test-timeout       a test that never settles fails after the limit;
// --test-force-exit    ...and its file's process then exits even with a
//                      timer or socket still open (without it, it does not);
// --import=./tests/setup/bounded-assert.mjs
//                      equality assertions on values holding large arrays
//                      fail without the diff. A diff blocks the event loop,
//                      so the timeout cannot stop it.
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {test} from 'node:test'

const root=new URL('../../',import.meta.url)
const {scripts}=JSON.parse(readFileSync(new URL('package.json',root),'utf8'))
const runners=Object.entries(scripts).filter(([,cmd])=>/\bnode --test\b/.test(cmd))
const PRELOAD='--import=./tests/setup/bounded-assert.mjs'

test('every node --test script sets a per-test timeout of at most 10 minutes, forces exit and preloads bounded-assert',()=>{
  assert.deepEqual(runners.map(([name])=>name).sort(),['test','test:public'])
  for(const [name,cmd] of runners){
    const words=cmd.split(/\s+/)
    const ms=Number(words.find(w=>w.startsWith('--test-timeout='))?.slice(15))
    assert.ok(ms>0&&ms<=600000,`${name}: ${cmd}`)
    assert.ok(words.includes('--test-force-exit'),name)
    assert.ok(words.includes(PRELOAD),name)
  }
})

// Run a fixture with the `test` script's own flags (its timeout scaled down to
// 2 s so this stays fast). If the run is still going after 60 s the watchdog
// kills its whole process group (the runner's per-file child included) and the
// test fails.
function run(fixture,env={}){
  const flags=scripts.test.split(/\s+/).filter(f=>f.startsWith('--test-')||f.startsWith('--import='))
    .map(f=>f.startsWith('--test-timeout=')?'--test-timeout=2000':f)
  // Without NODE_TEST_CONTEXT the child is a top-level run, not a nested one.
  const {NODE_TEST_CONTEXT,...inherited}=process.env
  const child=spawn(process.execPath,['--test',...flags,'--test-reporter=tap','tests/platform/fixtures/'+fixture],
    {cwd:root,env:{...inherited,...env},detached:true,stdio:['ignore','pipe','pipe']})
  let out=''
  child.stdout.on('data',d=>out+=d)
  child.stderr.on('data',d=>out+=d)
  const start=performance.now()
  return new Promise(resolve=>{
    const watchdog=setTimeout(()=>{try{process.kill(-child.pid,'SIGKILL')}catch{}},60000)
    child.on('close',(code,signal)=>{clearTimeout(watchdog);resolve({code,signal,out,seconds:(performance.now()-start)/1000})})
  })
}
const skip=process.platform==='win32'&&'process groups'

test('a test that never settles fails within seconds and its process exits',{skip,timeout:90000},async()=>{
  const r=await run('hangs.mjs')
  assert.equal(r.signal,null,'killed by the watchdog: the run never ended\n'+r.out)
  assert.notEqual(r.code,0,r.out)
  // The runner reports a timed-out test as cancelled.
  assert.match(r.out,/^not ok 1 - never finishes$/m,r.out)
  assert.match(r.out,/^# cancelled 1$/m,r.out)
  assert.ok(r.seconds<30,`${r.seconds.toFixed(1)} s`)
})

test('a failed equality on a pixel buffer fails without a diff',{skip,timeout:90000},async()=>{
  const r=await run('big-diff.mjs')
  assert.equal(r.signal,null,'killed by the watchdog\n'+r.out.slice(0,2000))
  assert.notEqual(r.code,0,r.out.slice(0,2000))
  assert.match(r.out,/^not ok 1 - fails on a pixel buffer$/m,r.out.slice(0,2000))
  assert.match(r.out,/assert\.equal failed on values holding over 2048 array elements \(diff skipped/,r.out.slice(0,2000))
  // One element per line is the diff's signature: the preload must keep it out.
  assert.ok(r.out.length<20000,`${r.out.length} chars of output`)
  assert.ok(r.seconds<30,`${r.seconds.toFixed(1)} s`)
})
