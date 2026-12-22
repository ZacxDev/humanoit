import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {renderMode,chromiumArgs,isSoftwareRenderer,rendererProblem,rendererMismatch,runRenderer,FORCE_FLAG}
  from '../../scripts/qa/match-eval/renderer.mjs'

// Renderer strings read from the editor page on this project's eval host (2026-12-21).
const NVIDIA_GL='ANGLE (NVIDIA Corporation, NVIDIA GeForce RTX 5080/PCIe/SSE2, OpenGL 4.5.0)'
const NVIDIA_VK='ANGLE (NVIDIA, Vulkan 1.4.357 (NVIDIA NVIDIA GeForce RTX 5080 (0x00002C02)), NVIDIA)'
const SWIFTSHADER='ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)'
const LLVMPIPE='ANGLE (Mesa, llvmpipe (LLVM 19.1.7 256 bits), OpenGL 4.5)'

test('render mode: GPU by default; --software or HUMANOIT_EVAL_GPU=0 for SwiftShader', ()=>{
  assert.equal(renderMode(),'gpu')
  assert.equal(renderMode({env:{}}),'gpu')
  assert.equal(renderMode({env:{HUMANOIT_EVAL_GPU:''}}),'gpu')
  assert.equal(renderMode({env:{HUMANOIT_EVAL_GPU:'1'}}),'gpu')
  assert.equal(renderMode({gpu:true,env:{}}),'gpu')
  assert.equal(renderMode({software:true,env:{}}),'software')
  assert.equal(renderMode({env:{HUMANOIT_EVAL_GPU:'0'}}),'software')
  // A flag beats the variable, either way.
  assert.equal(renderMode({software:true,env:{HUMANOIT_EVAL_GPU:'1'}}),'software')
  assert.equal(renderMode({gpu:true,env:{HUMANOIT_EVAL_GPU:'0'}}),'gpu')
})

test('render mode: both flags, or any other HUMANOIT_EVAL_GPU value, is a usage error', ()=>{
  assert.throws(()=>renderMode({gpu:true,software:true,env:{}}),{message:'--gpu and --software are mutually exclusive'})
  for(const v of ['true','false','yes','2','gpu'])
    assert.throws(()=>renderMode({env:{HUMANOIT_EVAL_GPU:v}}),{message:`HUMANOIT_EVAL_GPU must be 1 or 0, got '${v}'`})
})

test('chromium args per mode are the measured ones', ()=>{
  assert.deepEqual(chromiumArgs('software'),['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist'])
  assert.deepEqual(chromiumArgs('gpu'),['--no-sandbox','--enable-gpu','--ignore-gpu-blocklist','--use-angle=gl'])
})

test('software rasterisers are recognised, GPU renderers are not', ()=>{
  assert.equal(isSoftwareRenderer(SWIFTSHADER),true)
  assert.equal(isSoftwareRenderer(LLVMPIPE),true)
  assert.equal(isSoftwareRenderer('Google SwiftShader'),true)
  assert.equal(isSoftwareRenderer(NVIDIA_GL),false)
  assert.equal(isSoftwareRenderer(NVIDIA_VK),false)
  assert.equal(isSoftwareRenderer(null),false)
})

test('GPU mode fails on a software renderer or an unreadable one; software mode never does', ()=>{
  assert.equal(rendererProblem('gpu',NVIDIA_GL),null)
  assert.equal(rendererProblem('gpu',NVIDIA_VK),null)
  assert.equal(rendererProblem('gpu',SWIFTSHADER),`GPU mode: the page fell back to a software renderer (${SWIFTSHADER})`)
  assert.equal(rendererProblem('gpu',LLVMPIPE),`GPU mode: the page fell back to a software renderer (${LLVMPIPE})`)
  for(const r of [null,undefined,'','  '])
    assert.equal(rendererProblem('gpu',r),'GPU mode: the page reported no WebGL renderer string, so it cannot be shown to be a GPU')
  assert.equal(rendererProblem('software',SWIFTSHADER),null)
  assert.equal(rendererProblem('software',NVIDIA_GL),null)
  assert.equal(rendererProblem('software',null),null)
})

test('runs on different renderers do not compare; two legacy runs still do', ()=>{
  assert.equal(rendererMismatch(NVIDIA_GL,NVIDIA_GL),null)
  assert.equal(rendererMismatch(null,null),null)
  assert.equal(rendererMismatch(NVIDIA_GL,SWIFTSHADER),`runs were made on different WebGL renderers: '${NVIDIA_GL}' vs '${SWIFTSHADER}'`)
  // GL and Vulkan on the same card fit different sliders: a mismatch too.
  assert.equal(rendererMismatch(NVIDIA_GL,NVIDIA_VK),`runs were made on different WebGL renderers: '${NVIDIA_GL}' vs '${NVIDIA_VK}'`)
  assert.equal(rendererMismatch(NVIDIA_GL,null),`runs were made on different WebGL renderers: '${NVIDIA_GL}' vs 'unknown (no renderer in meta.json)'`)
  assert.equal(rendererMismatch(null,SWIFTSHADER),`runs were made on different WebGL renderers: 'unknown (no renderer in meta.json)' vs '${SWIFTSHADER}'`)
})

const runDir=meta=>{
  const d=mkdtempSync(join(tmpdir(),'eval-renderer-'))
  if(meta)writeFileSync(join(d,'meta.json'),JSON.stringify(meta))
  return d
}

test('runRenderer reads meta.json; a run without it, or without the field, is unknown', async ()=>{
  const dirs=[runDir({label:'a',sha:'abc1234',renderer:NVIDIA_GL}),runDir({label:'b',sha:'abc1234'}),runDir(null)]
  try{
    assert.equal(await runRenderer(dirs[0]),NVIDIA_GL)
    assert.equal(await runRenderer(dirs[1]),null)
    assert.equal(await runRenderer(dirs[2]),null)
  }finally{for(const d of dirs)rmSync(d,{recursive:true})}
})

const script=name=>fileURLToPath(new URL(`../../scripts/qa/match-eval/${name}`,import.meta.url))
const cli=(name,...args)=>spawnSync(process.execPath,[script(name),...args],{encoding:'utf8'})

for(const name of ['compare.mjs','report.mjs']){
  test(`${name} refuses runs on different renderers (exit 2) unless ${FORCE_FLAG}`, ()=>{
    const gpu=runDir({label:'g',sha:'abc1234',renderer:NVIDIA_GL}),sw=runDir({label:'s',sha:'abc1234',renderer:SWIFTSHADER})
    const gpu2=runDir({label:'g2',sha:'abc1234',renderer:NVIDIA_GL})
    try{
      const refused=cli(name,gpu,sw)
      assert.equal(refused.status,2)
      assert.equal(refused.stderr.trim(),`refused: runs were made on different WebGL renderers: '${NVIDIA_GL}' vs '${SWIFTSHADER}'. `+
        `Pass ${FORCE_FLAG} to ${name==='compare.mjs'?'compare anyway':'measure the spread anyway'}.`)
      const forced=cli(name,gpu,sw,FORCE_FLAG)
      assert.equal(forced.status,0,forced.stderr)
      assert.match(forced.stderr,/^WARNING runs were made on different WebGL renderers/)
      const same=cli(name,gpu,gpu2)
      assert.equal(same.status,0,same.stderr)
      assert.equal(same.stderr,'')
    }finally{for(const d of [gpu,sw,gpu2])rmSync(d,{recursive:true})}
  })
}
