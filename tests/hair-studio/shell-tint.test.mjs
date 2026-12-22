// The designed-shell colour correction (hair-studio/shell-tint.js) and where it applies.
import test from 'node:test'
import assert from 'node:assert/strict'
import {shellTint,strandTint} from '../../src/hair-studio/shell-tint.js'
import {designHair,finishDesign} from '../../src/hair-studio/design/fit.js'
import {authorHair} from '../../src/hair-studio/author.js'
import {validateGroom,settings} from '../../src/hair-studio/curves.js'
import {pigmentGroom} from '../../src/app/match-image/hair-pigment.js'

test('shellTint inverts the shell render response (values from a separate numpy CIELAB)',()=>{
  assert.equal(shellTint('#b7ada8'),'#fff3e9')
  assert.equal(shellTint('#8a4524'),'#ad5103')
  assert.equal(shellTint('#211a15'),'#170a00')
  assert.equal(shellTint('nope'),'nope')
})

test('strandTint corrects only a designed shell; every other groom draws its colour as given',()=>{
  assert.equal(strandTint({shellTint:true},'#8a4524'),'#ad5103')
  assert.equal(strandTint({},'#8a4524'),'#8a4524')
  assert.equal(strandTint({shellTint:'yes'},'#8a4524'),'#8a4524')
  assert.equal(strandTint(undefined,'#8a4524'),'#8a4524')
})

test('the hair design tools mark their shell (the photo drop and the wizard design path share finishDesign)',()=>{
  const design={family:'bob',front:[[0,-90,90]],ends:[-150,-150]}
  const {groom}=authorHair(designHair(design).recipe)
  assert.equal(groom.shellTint,undefined)
  finishDesign(groom,design)
  assert.equal(groom.shellTint,true)
  validateGroom(groom,true)
})

test('shellTint is validated: only true, and only on a strand-only cut',()=>{
  const design={family:'bob',front:[[0,-90,90]],ends:[-150,-150]}
  const {groom}=authorHair(designHair(design).recipe)
  finishDesign(groom,design)
  assert.throws(()=>validateGroom({...groom,shellTint:false},true),/Invalid hairstyle data/)
  assert.throws(()=>validateGroom({...settings('bob'),shellTint:true},false),/Invalid hairstyle data/)
})

test('the sheen cap follows the drawn colour: a shell drawn darker than its sample gets the cap of the drawn colour',()=>{
  // #211a15 (luma 27.1 -> cap 33) is drawn as #170a00 (luma 12.0 -> cap 14).
  assert.equal(pigmentGroom({gloss:31},'#211a15').gloss,31)
  assert.equal(pigmentGroom({gloss:31,shellTint:true},'#211a15').gloss,14)
  assert.deepEqual([pigmentGroom({gloss:31,shellTint:true},'#211a15').accent,pigmentGroom({gloss:31,shellTint:true},'#211a15').rootColor],['#211a15','#211a15'])
})
