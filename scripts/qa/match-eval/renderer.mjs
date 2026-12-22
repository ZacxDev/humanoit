// Which WebGL renderer a match-eval run used, and the guards around it.
//
// The fitted sliders depend on the renderer: the same code gave obama-face
// wingFlare -9 on an NVIDIA GPU (ANGLE/OpenGL), +30 on the same GPU through
// ANGLE/Vulkan and -25 on SwiftShader (measured 2026-12-21). So a run records
// UNMASKED_RENDERER_WEBGL in meta.json, GPU mode (the default) refuses to
// fall back to a software rasteriser, and report/compare/gate refuse to put
// two runs (or a run and the bar file) made on different renderers side by
// side (report/compare unless told to; the gate never).
import {readFile} from 'node:fs/promises'
import {join} from 'node:path'

// Software rendering (--software): byte-deterministic on any host, ~5 s a render.
export const SOFTWARE_ARGS=['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']
// GPU rendering (the default): ANGLE on the host's OpenGL driver, ~60-80 ms a
// render. OpenGL is pinned: the same card through ANGLE/Vulkan fits different
// sliders. `gl`, not `gl-egl`: on a hybrid host gl-egl picked the integrated GPU.
export const GPU_ARGS=['--no-sandbox','--enable-gpu','--ignore-gpu-blocklist','--use-angle=gl']

// GPU unless --software: one switch, no environment variable, so a run's
// renderer mode is always visible on its command line.
export const renderMode=({software=false}={})=>software?'software':'gpu'

// What a GPU run prints when it cannot use the GPU (exit 3).
export const NO_GPU_HINT='Re-run with --software to render with SwiftShader (slower; gate.mjs refuses it against GPU-measured bars).'

// The renderer probe must not hang a GPU-less host: resolve p, or reject after ms.
export function withTimeout(p,ms,what){
  let timer
  return Promise.race([p,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error(`${what} timed out after ${ms} ms`)),ms)})]).finally(()=>clearTimeout(timer))
}

export const chromiumArgs=mode=>mode==='gpu'?GPU_ARGS:SOFTWARE_ARGS

// Software rasterisers a GPU-mode Chromium can silently fall back to.
const SOFTWARE=/swiftshader|llvmpipe|softpipe|lavapipe/i
export const isSoftwareRenderer=renderer=>typeof renderer==='string'&&SOFTWARE.test(renderer)

// null when the renderer is acceptable for the mode, else why not. In GPU
// mode an unreadable renderer string fails too: it cannot be shown to be a GPU.
export function rendererProblem(mode,renderer){
  if(mode!=='gpu')return null
  if(typeof renderer!=='string'||!renderer.trim())return 'GPU mode: the page reported no WebGL renderer string, so it cannot be shown to be a GPU'
  if(isSoftwareRenderer(renderer))return `GPU mode: the page fell back to a software renderer (${renderer})`
  return null
}

// meta.json's renderer; null for runs made before run.mjs recorded it.
export async function runRenderer(dir){
  const meta=await readFile(join(dir,'meta.json'),'utf8').then(JSON.parse,()=>null)
  return typeof meta?.renderer==='string'?meta.renderer:null
}

// null when two runs may be compared, else why not. Runs that both predate
// the field compare as before (both were made by the SwiftShader-only run.mjs
// of that time); one recorded and one unknown is a mismatch, because nothing
// shows the unknown one used the same renderer.
export function rendererMismatch(a,b){
  if(a===b)return null
  return `runs were made on different WebGL renderers: '${a??'unknown (no renderer in meta.json)'}' vs '${b??'unknown (no renderer in meta.json)'}'`
}

export const FORCE_FLAG='--allow-renderer-mismatch'
