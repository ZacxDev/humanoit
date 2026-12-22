import test from 'node:test'
import assert from 'node:assert/strict'
import {unzipSync,zipSync} from 'fflate'
import {project} from '../../src/app/models.js'
import {captureFace,useFace,sameFace,presetCards,selectedFace} from '../../src/app/face-recipe.js'
import {bundle,readProject,normalizeProject,checkedFace} from '../../src/app/storage.js'
import {packFaceMap,mapSize} from '../../src/skin/face-map.js'

const card=(s,name)=>checkedFace({...captureFace(s),name,id:crypto.randomUUID(),thumb:'data:image/jpeg;base64,QQ=='})
test('swapping identities preserves the expression, body, hair, wardrobe, camera and references',()=>{
  const s=project('asian'),other=project('neutral')
  s.head.expression={smile:.5}
  s.head.rawExpression={jaw:.4}
  s.head.teeth={jawOpen:.7}
  s.look.hairColor='#aaaaaa'
  s.look.groom={cut:'test'}
  s.look.keyPower=46
  s.look.skinBodySpots=31
  s.attachments.faceReferenceFront={id:'test'}
  s.wardrobe={items:[{id:1}]}
  s.camera={focal:82}
  other.head.anatomy={left:{hairTuft:75}}
  other.head.tissue=true
  other.head.expression={blink:1}
  other.look.keyPower=160
  other.look.eyeInnerMix=23
  other.look.browLength=78
  const before=structuredClone(s),a=card(s,'First'),b=card(other,'Second')
  useFace(s,b)
  assert.ok(sameFace(s,b))
  assert.deepEqual(s.head.expression,before.head.expression)
  assert.deepEqual(s.head.rawExpression,before.head.rawExpression)
  assert.equal(s.head.teeth.jawOpen,.7)
  assert.equal(s.look.keyPower,46)
  assert.equal(s.look.skinBodySpots,31)
  assert.equal(s.look.browLength,78)
  s.head.anatomy.left.hairTuft=4
  assert.equal(b.head.anatomy.left.hairTuft,75)
  assert.ok(!sameFace(s,b))
  useFace(s,a)
  assert.deepEqual(s,before)
  useFace(s,b,true)
  assert.equal(s.look.keyPower,160)
  useFace(s,a,true)
  assert.deepEqual(s,before)
})
test('several face maps survive a portable archive, and missing or corrupt faces fail closed',async()=>{
  const s=project('asian')
  const pixels=new Uint8Array(mapSize*mapSize*3)
  s.faceLibrary=Array.from({length:4},(_,i)=>{
    const q=project('asian')
    q.look.faceMap=packFaceMap(pixels.fill(i))
    return card(q,'Face '+i)
  })
  const bytes=await bundle(s)
  const copy=await readProject(bytes)
  assert.deepEqual(copy.faceLibrary,s.faceLibrary)
  copy.faceLibrary[0].head.values.noseWidth=13
  assert.equal(s.faceLibrary[0].head.values.noseWidth,undefined)
  const files=unzipSync(bytes)
  assert.ok(files['project.json'].length<2e6)
  files['faces.json'][1]^=1
  await assert.rejects(readProject(zipSync(files)),/face library/)
  delete files['faces.json']
  await assert.rejects(readProject(zipSync(files)),/face library/)
  assert.equal((await readProject(bytes,undefined,{faceOnly:true})).faceLibrary,undefined)
})
test('legacy projects have no inherited collection and imported library data is validated',async()=>{
  const s=project('asian'),a=card(s,'A')
  assert.equal((await readProject(await bundle(s))).faceLibrary,undefined)
  for(const faceLibrary of [[a,a],[{...a,thumb:'https://invalid.example/'}],[{...a,look:{faceMap:'bad'}}],[{...a,head:{preset:'neutral',test:'a'.repeat(3000)}}]]){
    assert.throws(()=>normalizeProject({...s,faceLibrary}))
  }
  assert.throws(()=>captureFace({...s,attachments:{face:{id:'dna'}}}),/imported/)
})

test('one picker distinguishes a fitted Neutral head and combines identical personal and project copies',()=>{
  const s=project('asian'),base=card(s,'Neutral')
  s.head.neckFit={length:-20,width:-8}
  const personal=card(s,'Fitted'),saved=card(s,'Fitted copy')
  const entries=presetCards([base],[saved],[personal])
  assert.equal(entries.length,2)
  assert.equal(entries[1].project.id,saved.id)
  assert.equal(entries[1].personal.id,personal.id)
  assert.equal(selectedFace(s,entries,false),1)
  s.head.expression={smile:.3}
  s.look.keyPower=260
  assert.equal(selectedFace(s,entries,false),1)
  assert.equal(selectedFace(s,entries,true),-1)
  useFace(s,base)
  assert.equal(s.head.neckFit,undefined)
  assert.equal(selectedFace(s,entries,false),0)
  useFace(s,personal)
  assert.deepEqual(s.head.neckFit,{length:-20,width:-8})
  saved.head.neckFit.width=-3
  assert.equal(presetCards([base],[saved],[personal]).length,3)
})

test('reject malformed neck fit values before loading a face or a project',()=>{
  for(const neckFit of [null,[],{length:-200},{width:'-12'},{width:Infinity},{height:12}]){
    const s=project('asian')
    s.head.neckFit=neckFit
    assert.throws(()=>normalizeProject(s),/neck fit|Invalid project value/)
    assert.throws(()=>card(s,'Invalid'),/neck fit|Invalid project value/)
  }
})

test('a package and matching saved faces share a tile without losing either saved ID',()=>{
  const s=project('asian')
  const builtIn={...card(s,'Sample'),packageId:'sample'}
  const saved=card(s,'Sample'),personal=card(s,'Sample')
  const [entry,...others]=presetCards([builtIn],[saved],[personal])
  assert.equal(others.length,0)
  assert.equal(entry.project,saved)
  assert.equal(entry.personal,personal)
  assert.equal(entry.row,builtIn)
  saved.head.neckFit={length:-2,width:0}
  assert.equal(presetCards([builtIn],[saved],[personal]).length,2)
})

test('legacy face copies share the matching realistic package and keep independent IDs',()=>{
  const s=project('asian'),saved=card(s,'Sample'),personal=card(s,'Sample')
  const pack={...saved,packageId:'sample',recommendedFill:'realistic'}
  delete personal.recommendedFill
  delete saved.recommendedFill
  const [entry,...extra]=presetCards([pack],[saved],[personal])
  assert.equal(extra.length,0)
  assert.equal(entry.project,saved)
  assert.equal(entry.personal,personal)
  assert.equal(entry.row,pack)
  saved.recommendedFill='anime'
  assert.equal(presetCards([pack],[saved],[personal]).length,2)
})
