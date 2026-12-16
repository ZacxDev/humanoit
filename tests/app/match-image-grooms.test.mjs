// Package-bound: the photo match's hair candidates measured from the REAL
// installed strands. Needs the MetaHuman grooms (HUMANOIT_EPIC_ROOT, or a
// merged view of its Runtime folder) and the Shadow Blonde library pack in
// HUMANOIT_PACKAGES_ROOT/Library (downloaded through Companion).
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {epicRoot,modelRoot} from '../../services/epic-paths.mjs'
import files from '../../services/pack-files.json' with {type:'json'}
import {hairPackages,verifiedFile} from '../../src/content/character-library.js'
import {decodeEpicGroom} from '../../src/hair-studio/epic-grooms.js'
import {readStyle} from '../../src/hair-studio/bake.js'
import {decodeAsset} from '../../src/hair-studio/import.js'
import {hairStyles} from '../../src/app/match-image/index.js'
import {pickHairStyle} from '../../src/app/match-image/hair.js'

const buffer=b=>b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength)
const cuts=[{cut:'Hair_S_Casual',name:'Short Casual',id:'epic:Hair_S_Casual'},{cut:'Hair_M_BobStraight',name:'Bob Straight',id:'epic:Hair_M_BobStraight'}]
// The production candidate builder over the files Companion serves.
const styles=()=>hairStyles({
  installedGrooms:async()=>cuts,
  epicFibers:async cut=>decodeEpicGroom(buffer(await readFile(join(epicRoot,'Runtime/epic/grooms',cut+'.bin')))).fibers,
  hairPackages,
  installed:async()=>true,
  libraryFibers:async item=>{
    const key=item.keys[1],bytes=await readFile(join(modelRoot,'Library',files[key].sha256))
    const {asset}=readStyle(await verifiedFile(key,buffer(bytes)))
    return decodeAsset(asset).fibers
  }})

test('real candidates: length and fringe from the installed strands',async()=>{
  const rows=await styles()
  assert.deepEqual(rows.map(({id,length,belowChin,fringe})=>({id,length,belowChin,fringe})),[
    // Chin length (tips 12 mm below the chin), despite the M in its key.
    {id:'epic:Hair_S_Casual',length:'short',belowChin:-.249,fringe:false},
    {id:'epic:Hair_M_BobStraight',length:'short',belowChin:.065,fringe:false},
    {id:'library:shadow-blonde',length:'long',belowChin:1.694,fringe:true}])
  assert.deepEqual(rows.map(r=>r.fringeCover),[.002,.078,1])
})

test('the catalog traits used before download match the pack\'s measured strands',async()=>{
  const measured=(await styles()).find(r=>r.id==='library:shadow-blonde')
  const {traits}=hairPackages.find(item=>item.id==='shadow-blonde')
  assert.deepEqual(traits,{length:measured.length,fringe:measured.fringe})
})

test('a long, heavily fringed photo (the operator\'s measurements) picks Shadow Blonde over the built-in cuts',async()=>{
  const photo={confident:true,length:'long',fringe:.695,belowChin:1.12,reachesBottom:false}
  const pick=pickHairStyle(photo,await styles())
  assert.deepEqual([pick.id,pick.exact,pick.download,pick.noBangs],['library:shadow-blonde',true,null,false])
})
