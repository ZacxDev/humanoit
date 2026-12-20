import test from 'node:test'
import assert from 'node:assert/strict'
import {DataUtils} from 'three'
import {readFileSync,mkdtempSync,mkdirSync,rmSync} from 'node:fs'
import {resolveAsset} from '../services/epic-paths.mjs'
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {skinControls,skinDefaults,readSkin,applyFinish,tones} from '../src/skin/parameters.js'
import {spectralGain} from '../src/skin/spectrum.js'
import {diffusionMap} from '../src/skin/diffusion.js'
import {skinMaterial,skinGLSL} from '../src/skin/material.js'
import {skinValues,readSkinFile} from '../src/skin/file.js'
import {complexionUniforms} from '../src/portrait/complexion.js'
import {project} from '../src/app/models.js'
import {bundle,readProject} from '../src/app/storage.js'

test('skin controls have distinct IDs, finite bounds, and legacy fallback values',()=>{
  assert.equal(Object.keys(skinDefaults).length,skinControls.length)
  assert.deepEqual(readSkin({}),skinDefaults)
  for(const c of skinControls){
    assert.ok(c.min<=c.default&&c.default<=c.max&&c.max>c.min&&c.step>0)
    assert.equal(readSkin({[c.id]:Infinity})[c.id],c.default)
    assert.equal(readSkin({[c.id]:c.min-10})[c.id],c.min)
    assert.equal(readSkin({[c.id]:c.max+10})[c.id],c.max)
  }
})
test('relative absorption preserves swatches and increased melanin attenuates red',()=>{
  for(const hex of tones){
    const red=(parseInt(hex.slice(1,3),16)/255)**2.2
    assert.deepEqual(spectralGain(skinDefaults,red),[1,1,1])
    let previous=Infinity
    for(let m=-100;m<=100;m+=5){
      const values=spectralGain({...skinDefaults,skinMelanin:m},red)
      assert.ok(values.every(x=>Number.isFinite(x)&&x>0))
      assert.ok(values[0]<previous)
      previous=values[0]
    }
  }
})
test('curved terminators spread most in red, flat Lambert stays unchanged',()=>{
  const a=diffusionMap(),b=diffusionMap()
  assert.equal(a.image.data,b.image.data)
  assert.notEqual(a,b)
  const delta=(row,x)=>Array.from(a.image.data.slice(4*(row*129+x),4*(row*129+x)+3),v=>DataUtils.fromHalfFloat(v))
  for(let i=0;i<129;i++)assert.ok(delta(0,i).every(x=>x===0))
  const [r,g,blue]=delta(35,64)
  assert.ok(r>g&&g>blue&&blue>0)
  assert.ok(delta(35,128).every(x=>x<0))
  a.dispose();b.dispose()
})
test('bind-pose optics cover every vertex and include both thin and thick regions',()=>{
  for(const [id,count] of [['epic',54412],['momentum',75666]]){
    const data=readFileSync(resolveAsset('public/studio/'+id+'.skin'))
    assert.equal(data.length,count*2)
    assert.ok(data.some((v,i)=>i%2===1&&v<48))
    assert.ok(data.some((v,i)=>i%2===1&&v===255))
    assert.ok(data.some((v,i)=>i%2===0&&v>85))
  }
})
test('finish changes, diagnostic state and disposals stay local to their owner',()=>{
  const look=project('asian').look
  look.skinMelanin=40;look.skinRed=124
  applyFinish(look,'Oily')
  assert.equal(look.skinMelanin,40)
  assert.equal(look.skinRed,124)
  assert.equal(look.skinOil,72)
  const a=complexionUniforms(),b=skinMaterial(a)
  let disposed=0
  b.uniforms.skinDiffusion.value.addEventListener('dispose',()=>disposed++)
  b.uniforms.skinLight.value.z=4
  b.update(look)
  assert.equal(b.uniforms.skinLight.value.z,4)
  assert.equal(b.uniforms.skinOil.value.x,.72)
  b.dispose();a.dispose()
  assert.equal(disposed,1)
})
test('full project round trip preserves every skin setting and unrelated edits',async()=>{
  const s=project('asian')
  for(const c of skinControls)s.look[c.id]=c.max
  s.look.skin='#714335';s.look.eyeColor='#112233'
  const restored=await readProject(await bundle(s))
  assert.deepEqual(restored.look,s.look)
  assert.equal(restored.pose,s.pose)
})
test('micro-normal bake is centered, has variance and uses a complete 1024 square',()=>{
  const bytes=readFileSync(new URL('../public/studio/micro-normal.bin',import.meta.url))
  assert.equal(bytes.length,1024*1024*4)
  let x=0,y=0,variance=0,cavity=0
  for(let i=0;i<bytes.length;i+=4){
    x+=bytes[i]-128;y+=bytes[i+1]-128
    variance+=bytes[i+3]/1020;cavity+=bytes[i+2]/255
  }
  const n=1024*1024
  assert.ok(Math.abs(x/n)<.01&&Math.abs(y/n)<.01)
  assert.ok(Math.abs(variance/n-.00865)<.0001)
  assert.ok(Math.abs(cavity/n-.12783)<.0001)
})

test('Natural uses reproducible pore relief without any source textures',()=>{
  const look={skinTexture:0,skinNormal:0,skinPoreScale:45}
  applyFinish(look,'Natural')
  assert.deepEqual([look.skinTexture,look.skinPoreScale,look.skinNormal],[65,100,65])
  const cwd=mkdtempSync(join(tmpdir(),'skin-bake-'))
  try{
    mkdirSync(join(cwd,'public/studio'),{recursive:true})
    execFileSync(process.execPath,[fileURLToPath(new URL('../scripts/skin/micro.mjs',import.meta.url))],{cwd})
    const asset='public/studio/micro-normal.bin'
    assert.ok(readFileSync(join(cwd,asset)).equals(readFileSync(new URL('../'+asset,import.meta.url))))
  }finally{rmSync(cwd,{recursive:true,force:true})}
})

// Under-eye redness (skinEyeRed) is new: every saved look, skin file and face
// recipe made before it has no such field and must render as before.
test('under-eye redness: a look without it reads 0 and sets a zero shader term; old skin files still import',()=>{
  assert.equal(readSkin({}).skinEyeRed,0)
  assert.equal(readSkin({skinEyeRed:-50}).skinEyeRed,-50)
  const a=complexionUniforms(),b=skinMaterial(a)
  b.update({skin:'#c8a08c'})
  assert.equal(b.uniforms.skinSpecks.value.w,0)
  b.update({skin:'#c8a08c',skinEyeRed:-50})
  assert.equal(b.uniforms.skinSpecks.value.w,-.5)
  b.dispose();a.dispose()
  // The term multiplies the skin by exp(patch x skinSpecks.w x K): 1 at 0.
  assert.ok(skinGLSL.includes('varied*=exp(eyes*skinSpecks.w*vec3(.3,-.09,0.));'))
  const file=look=>({format:'humanoit-skin-1',skin:skinValues(look)})
  const old=file({skin:'#c8a08c',skinEye:40})
  delete old.skin.skinEyeRed
  assert.equal(readSkinFile(old).skinEyeRed,0)
  assert.equal(readSkinFile(file({skin:'#c8a08c',skinEyeRed:-50})).skinEyeRed,-50)
  const bad=file({skin:'#c8a08c'});bad.skin.skinEyeRed='red'
  assert.throws(()=>readSkinFile(bad),/Invalid skin file/)
})

test('lower-lid redness: a look without it reads 0 and sets a zero shader term; old skin files still import',()=>{
  assert.equal(readSkin({}).skinLidRed,0)
  const a=complexionUniforms(),b=skinMaterial(a)
  b.update({skin:'#c8a08c'})
  assert.equal(b.uniforms.skinLid.value.x,0)
  b.update({skin:'#c8a08c',skinLidRed:-50})
  assert.equal(b.uniforms.skinLid.value.x,-.5)
  b.dispose();a.dispose()
  assert.ok(skinGLSL.includes('varied*=exp(lidRim(p)*skinLid.x*vec3(.3,-.09,0.));'))
  const file=look=>({format:'humanoit-skin-1',skin:skinValues(look)})
  const old=file({skin:'#c8a08c'})
  delete old.skin.skinLidRed
  assert.equal(readSkinFile(old).skinLidRed,0)
  assert.equal(readSkinFile(file({skin:'#c8a08c',skinLidRed:-50})).skinLidRed,-50)
})

test('the lid-rim band the shader tints is the one the fit reads (periocular.js LID_RIM)',async()=>{
  const {lidGLSL}=await import('../src/portrait/periocular.js')
  const body=lidGLSL.slice(lidGLSL.indexOf('float lidRim'),lidGLSL.indexOf('float wetMargin'))
  assert.equal(body.replace(/\s+/g,' ').trim(),'float lidRim(vec3 p){ float x=abs(p.x)*1000.,y=p.y*1000.-1600.; if(p.z<.086)return 0.; return smoothstep(18.,25.,x)*(1.-smoothstep(42.,49.,x)) *lidBand(lowerMargin(x)-y-0.5,1.6); }')
})
