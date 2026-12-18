import {test} from 'node:test'
import assert from 'node:assert/strict'
import {toLab,fromLab} from '../../src/math/cielab.js'

const near=(got,want,tol,msg)=>got.forEach((v,i)=>assert.ok(Math.abs(v-want[i])<=tol,`${msg}: ${got} vs ${want}`))

test('sRGB to CIELAB (D65) matches the published reference values',()=>{
  // Reference: B. Lindbloom's sRGB/D65 calculator, 4 decimals.
  near(toLab([255,0,0]),[53.2408,80.0925,67.2032],1e-3,'red')
  near(toLab([0,255,0]),[87.7347,-86.1827,83.1793],1e-3,'green')
  near(toLab([0,0,255]),[32.2970,79.1875,-107.8602],1e-3,'blue')
  near(toLab([255,255,255]),[100,0,0],1e-4,'white is neutral')
  near(toLab([0,0,0]),[0,0,0],1e-9,'black')
  // Linear segment below the CIE threshold: Y = .000304 -> L* = 903.3 Y = .2742.
  near(toLab([1,1,1]),[.2742,0,0],1e-3,'near-black grey')
})

test('fromLab inverts toLab across the sRGB cube (under 1/1000 of a level)',()=>{
  let worst=0
  for(let r=0;r<256;r+=15)for(let g=0;g<256;g+=15)for(let b=0;b<256;b+=15)
    worst=Math.max(worst,...fromLab(toLab([r,g,b])).map((v,i)=>Math.abs(v-[r,g,b][i])))
  assert.ok(worst<1e-3,'worst round trip '+worst)
  assert.deepEqual(fromLab([150,0,0]).map(v=>+v.toFixed(6)),[255,255,255],'out of gamut clips to 255')
  assert.deepEqual(fromLab([-5,0,0]).map(v=>+v.toFixed(6)),[0,0,0],'and to 0')
})
