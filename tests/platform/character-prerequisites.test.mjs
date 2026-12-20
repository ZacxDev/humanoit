import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {dirname,join} from 'node:path'
import test from 'node:test'
import {characterInstallSize,characterPackages} from '../../services/character-catalog.mjs'
import {installCharacter} from '../../services/character-install.mjs'
import {validate} from '../../services/package-store.mjs'
import files from '../../services/pack-files.json' with {type:'json'}
import {editorFileSize} from '../../src/app/editor-file-size.js'

const groups=Object.values(characterPackages)

test('the review counts shared archives once and does not charge for decoder tools',()=>{
  const bytes=characterInstallSize(groups)
  assert.deepEqual(editorFileSize(groups,[]),{total:bytes,needsPython:true})
  assert.equal(editorFileSize([characterPackages.maps],[]).needsPython,false)
  assert.equal(editorFileSize([],[{bytes:37}]).total,37)
})

test('review and installation agree on Python requirements before fetching any sources',async t=>{
  const root=await mkdtemp(join(tmpdir(),'humanoit-prerequisites-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const stop=Error('stop before setup')
  const options={root,pack:root,signal:new AbortController().signal,progress:()=>{},
    receivePack:()=>assert.fail('unexpected network request')}
  for(const group of groups){
    const {id}=group
    assert.equal(editorFileSize([group],[]).needsPython,id!=='maps',id)
    let calls=0
    const run=()=>installCharacter(id,{...options,prepareTools(){
      calls++
      throw stop
    }})
    if(id==='maps'){
      await assert.rejects(run(),/body model/)
      assert.equal(calls,0)
      continue
    }
    await assert.rejects(run(),stop)
    assert.equal(calls,1,id)
    if(id!=='dna')continue

    // A preinstalled group skips setup only if every file passes its digest.
    for(const key of group.outputs){
      const path=join(root,key),data=Buffer.from(key)
      const original=files[key]
      t.after(()=>{files[key]=original})
      files[key]={bytes:data.length,sha256:createHash('sha256').update(data).digest('hex')}
      await mkdir(dirname(path),{recursive:true})
      await writeFile(path,data)
    }
    await run()
    assert.equal(calls,1)
    const last=group.outputs.at(-1)
    await writeFile(join(root,last),Buffer.alloc(files[last].bytes))
    await assert.rejects(run(),stop)
    assert.equal(calls,2)
  }
})

test('same-size package revisions must match one complete size and hash pair',()=>{
  const current=Buffer.from('new'),old=Buffer.from('old')
  const pin=b=>({bytes:b.length,sha256:createHash('sha256').update(b).digest('hex')})
  const record={...pin(current),legacy:pin(old)}
  for(const bytes of [current,old])assert.equal(validate(bytes,record),bytes)
  const changed=Buffer.from(old)
  changed[1]^=1
  assert.throws(()=>validate(changed,record),/checksum/)
  record.legacy.bytes++
  assert.throws(()=>validate(old,record),/checksum/)
})
