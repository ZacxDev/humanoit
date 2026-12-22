import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {characterPackages,characterRoute,characterRoutes,managedFolder} from '../../services/character-catalog.mjs'
import {installCharacter} from '../../services/character-install.mjs'
import {readMountedFile} from '../../services/package-store.mjs'
import pins from '../../services/character-pins.json' with {type:'json'}
import files from '../../services/pack-files.json' with {type:'json'}

test('retired hairstyle packages are unavailable and existing private files stay untouched',async t=>{
  assert.ok(!characterPackages.grooms)
  assert.ok(!pins.groups.grooms)
  assert.ok(!characterRoutes.has(characterRoute('grooms')))
  const root=await mkdtemp(join(tmpdir(),'humanoit-retired-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const pack=join(root,'pack')
  const folder=join(root,managedFolder,'grooms')
  const base='Runtime/epic/grooms/'
  await mkdir(pack)
  await mkdir(join(folder,base),{recursive:true})
  const old=['Hair_M_BobStraight','Hair_S_Casual']
  for(const name of old){
    assert.ok(!pins.inputs[name+'.uasset'])
    assert.ok(!files[base+name+'.bin'])
    await writeFile(join(folder,base,name+'.bin'),name)
  }
  await assert.rejects(installCharacter('grooms',{root,pack,signal:new AbortController().signal,progress:()=>{},
    prepareTools:()=>assert.fail('unexpected setup'),receivePack:()=>assert.fail('unexpected download')}),
    /Unknown character package/)
  for(const name of old){
    const key=base+name+'.bin'
    await assert.rejects(readMountedFile(key,pack,root),/Unknown package file/)
    assert.equal(await readFile(join(folder,key),'utf8'),name)
  }
})
