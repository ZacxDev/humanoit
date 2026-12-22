import assert from 'node:assert/strict'
import test from 'node:test'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdtempSync,mkdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {anchors} from '../../src/precision/solve/surface.js'
import {png} from '../../src/hair-studio/locks/game-glb.js'

const cli=fileURLToPath(new URL('../../scripts/precision/fit-reference.mjs',import.meta.url))
const mesh='v 0 0 1\nv -1 -1 -1\nv 1 -1 -1\nv 0 1 -1\nf 1 2 3\nf 1 3 4\nf 1 4 2\nf 2 4 3\n'
const digest=createHash('sha256').update(mesh).digest('hex')
function study(t){
  const dir=mkdtempSync(join(tmpdir(),'head-fit-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const file=join(dir,'example.obj')
  writeFileSync(file,mesh)
  const run=(...args)=>spawnSync(process.execPath,[cli,file,...args],{encoding:'utf8'})
  return {dir,file,run}
}

test('an offline preview and a rotated editor scan share the same registration pixels and digest',async t=>{
  const {dir,run}=study(t)
  const output=run('--out',dir,'--turn','90')
  assert.equal(output.status,0,output.stderr)
  const preview=readFileSync(join(dir,'overview.png'))
  assert.equal(preview.readUInt32BE(16),900)
  assert.equal(preview.readUInt32BE(20),900)
  const data=JSON.parse(readFileSync(join(dir,'marks.json')))
  assert.equal(data.sha256,digest)
  assert.equal(data.turn,90)
  assert.deepEqual(data.labels,Object.fromEntries(anchors))
  assert.deepEqual(data.marks,Object.fromEntries(anchors.map(([id])=>[id,[null,null]])))

  const results=[]
  globalThis.onmessage=null
  globalThis.postMessage=msg=>{if(!msg.message)results.push(msg)}
  t.after(()=>{delete globalThis.onmessage;delete globalThis.postMessage;delete globalThis.conformRoot})
  await import('../../src/precision/solve/worker.js')
  await globalThis.onmessage({data:{file:new Blob([mesh])}})
  await globalThis.onmessage({data:{turn:90}})
  assert.deepEqual(results.map(m=>m.sha256),[digest,digest])
  const pixels=results[1].rgba
  assert(pixels.some(v=>v))
  assert.notDeepEqual(pixels,results[0].rgba)
  assert.deepEqual(preview,Buffer.from(png(900,pixels)))
})

test('fail before loading the rig on incomplete, stale or conflicting marks and preserve older output',t=>{
  const {dir,run,file}=study(t),marks=join(dir,'marks.json')
  assert.equal(run('--out',dir).status,0)
  const preview=readFileSync(join(dir,'overview.png'))
  const fit=(...args)=>run('--out',dir,'--marks',marks,...args)
  assert.match(fit().stderr,/Invalid mark/)
  assert.match(fit('--turn','180').stderr,/orientation/)
  writeFileSync(file,mesh+'\n')
  assert.match(fit().stderr,/match this mesh/)
  assert.match(run('--out',dir).stderr,/Already exists/)
  assert.deepEqual(readFileSync(join(dir,'overview.png')),preview)
  assert.match(run('--out',dir,'--turn','45').stderr,/degrees/)
})

test('refuse private fit outputs in a Git checkout',t=>{
  const {dir,run}=study(t)
  mkdirSync(join(dir,'.git'))
  assert.match(run('--out',join(dir,'out')).stderr,/outside Git/)
})
