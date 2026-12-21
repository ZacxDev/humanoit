import {test} from 'node:test'
import assert from 'node:assert/strict'
import {strToU8,strFromU8,zipSync,unzipSync} from 'fflate'
import {readStyle} from '../../src/hair-studio/bake.js'
import {accentMask,guides,N,settings,stride} from '../../src/hair-studio/curves.js'
import {decodeAsset,encodeAsset,fitDefaults} from '../../src/hair-studio/import.js'
import {includeHairNotice} from '../../src/hair-studio/export-terms.js'
import {readBlendSource} from '../../src/hair-studio/blend-file.js'
import {blendHair} from '../../scripts/fit/blend-hair.mjs'

function checkpoint(offset,notice='synthetic',source=0){
  const src=new Float32Array(guides*stride)
  src[0]=source
  const wig=encodeAsset({strandOnly:true,src,fibers:new Float32Array(20000*stride),
    links:new Uint16Array(20000),follicleIds:new Uint32Array(20000)})
  const groom={...settings('custom'),strandOnly:true,pending:false,fit:fitDefaults,
    lockGroups:[{name:'Part',guides:[0]},{name:'Sweeps',guides:[1,2]},{name:'Crown',guides:[0,1]}],
    edits:[{op:'Shape',hits:[0,1,2].map(i=>[i,[N-1,offset,0,-offset]])},
      {op:'Pin',t:.5,delta:[0,0,0],hits:[[1,.75]]}]}
  const recipe={version:1,groom,color:offset===100?'#222222':'#aaaaaa'}
  return zipSync({'style.json':strToU8(JSON.stringify(recipe)),'wig.bin':new Uint8Array(wig),
    'TERMS.txt':strToU8(notice)},{level:1})
}

test('mix selected guide paths and keep original file, notice, pins and base finish',()=>{
  const a=checkpoint(100),b=checkpoint(300)
  const {bytes,changed}=blendHair(a,b,{Part:.25})
  assert.equal(changed,1)
  const actual=readStyle(bytes),expected=readStyle(a)
  const hits=expected.groom.edits[0].hits
  assert.equal(hits[0][1][1],100)
  hits[0][1]=[1,...Array(stride-6).fill(0),150,0,-150]
  assert.deepEqual(actual,expected)
  assert.equal(strFromU8(unzipSync(bytes)['TERMS.txt']),'synthetic')
  assert.equal(blendHair(a,b,{Part:1,Sweeps:.5}).changed,3)
  for(const weights of [{Part:.25,Sweeps:0,Crown:.25},{Sweeps:0,Crown:.25}]){
    assert.deepEqual(readStyle(blendHair(a,b,weights).bytes),expected)
  }
})

test('reject conflicting groups, empty changes, mismatched inputs and invalid weights',()=>{
  const a=checkpoint(100),b=checkpoint(200)
  assert.throws(()=>blendHair(a,b,{Crown:.2,Part:.5}),/Conflicting/)
  assert.throws(()=>blendHair(a,a,{Part:1}),/No guide/)
  assert.throws(()=>blendHair(a,checkpoint(200,'other'),{Part:1}),/notices/)
  assert.throws(()=>blendHair(a,checkpoint(200,'synthetic',.1),{Part:1}),/same strand/)
  for(const weights of [{Missing:1},{Part:-.1},{Part:2},{Part:'1'},{}])
    assert.throws(()=>blendHair(a,b,weights),/weight/)
})

test('optional local finish blends both tint directions and protects overlapping locks',()=>{
  const a=checkpoint(100),files=unzipSync(a)
  const withFinish=(tints,width,root)=>{
    const recipe=JSON.parse(strFromU8(files['style.json']))
    recipe.groom.edits.push({op:'Tint',t:.5,delta:[0,0,0],hits:tints.map((w,i)=>[i,w])})
    recipe.groom.guideWidths=Array(guides).fill(width)
    recipe.groom.rootOffsets=Array(guides).fill(root)
    return zipSync({...files,'style.json':strToU8(JSON.stringify(recipe))},{level:1})
  }
  const x=withFinish([.5,1,.25],100,10),y=withFinish([1,.5,1],120,30)
  const {bytes,changed}=blendHair(x,y,{Part:.5,Sweeps:.5},true)
  const result=readStyle(bytes).groom
  assert.equal(changed,3)
  assert.deepEqual(result.guideWidths.slice(0,4),[110,110,110,100])
  assert.deepEqual(result.rootOffsets.slice(0,4),[20,20,20,10])
  assert.deepEqual([...accentMask(result).slice(0,4)],[.75,.75,.625,0])
  const protectedResult=blendHair(x,y,{Sweeps:.5,Crown:0},true)
  assert.equal(protectedResult.changed,1)
  assert.deepEqual([...accentMask(readStyle(protectedResult.bytes).groom).slice(0,4)],[.5,1,.625,0])
  assert.throws(()=>blendHair(x,y,{Part:.5}),/No guide/)
})

test('editor accepts matching saved strands with their export terms and rejects a different solve',()=>{
  const original=readStyle(checkpoint(100)),asset=decodeAsset(original.asset),files={}
  includeHairNotice(files,original.groom,asset)
  const saved=checkpoint(300,strFromU8(files['TERMS.txt']))
  assert.deepEqual(readBlendSource(saved.buffer,asset,undefined,original.groom),readStyle(saved).groom)
  assert.throws(()=>readBlendSource(checkpoint(300),asset,undefined,original.groom),/notices/)
  const mismatch=decodeAsset(readStyle(checkpoint(100,'other',.2)).asset)
  assert.throws(()=>readBlendSource(saved,mismatch,undefined,original.groom),/same strand/)
})
