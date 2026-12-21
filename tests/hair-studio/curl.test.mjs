import {test} from 'node:test'
import assert from 'node:assert/strict'
import {N,stride,settings,style,validateGroom} from '../../src/hair-studio/curves.js'
import {curlStroke,commitCurl,presets} from '../../src/hair-studio/lock-curl.js'
import {curlSchema} from '../../src/hair-studio/design/schema.js'
import {designHair} from '../../src/hair-studio/design/fit.js'
import {authorHair} from '../../src/hair-studio/author.js'
import {commands,permission} from '../../src/automation/protocol.js'

const groups=[{name:'Left',guides:[0,1]},{name:'Right',guides:[2,3]}]
const out=Float32Array.from({length:stride*4},(_,k)=>{
  const id=Math.floor(k/stride),station=Math.floor(k%stride/3)
  return [(id<2?-1:1)*(.09+.005*(id%2)),1.71-station*.013,.01][k%3]
})
const base={out,zones:[2,2,3,3]}
test('curl the whole lock in phase, mirror depth, preserve roots and spacing',()=>{
  const {stroke,changed}=curlStroke(base,groups,{variation:0,start:.5,keepLength:false})
  assert.equal(changed,2)
  const [a,b,c,d]=stroke.hits.map(([,path])=>path)
  assert.deepEqual(a,b)
  assert.deepEqual(c,d)
  assert.ok(a.slice(1,34).every(v=>v===0))
  for(let j=1;j<a.length;j+=3){
    assert.equal(a[j]+c[j],0)
    assert.equal(a[j+2],c[j+2])
  }
  assert.ok(a.slice(34).some(v=>Math.abs(v)>800))
  assert.deepEqual(curlStroke(base,groups,{variation:0,start:.5,keepLength:false}).stroke,stroke)
})
test('scope, overlap, direction, resolution and empty selection',()=>{
  const edit=curlStroke(base,[...groups,{name:'Extra',guides:[0,3]}],{pitch:24},{zone:2})
  assert.equal(edit.limited,1)
  assert.deepEqual(edit.stroke.hits.map(([i])=>i),[0,1])
  assert.equal(curlStroke(base,[],{},{guideFilter:new Set([1])}).stroke.hits.length,1)
  assert.throws(()=>curlStroke(base,groups,{groups:['bad']}),/Unknown/)
  assert.throws(()=>curlStroke(base,groups,{},{guideFilter:new Set()}),/No curlable/)
  assert.notDeepEqual(curlStroke(base,groups,{direction:'reverse'}),curlStroke(base,groups,{}))
  assert.notDeepEqual(curlStroke(base,groups,{roll:32}),curlStroke(base,groups,{}))
  for(const input of [{radius:0},{pitch:-1},{start:1},{tip:4},{groups:[]},{typo:4}])
    assert.equal(curlSchema.safeParse(input).success,false)
  assert.equal(permission('humanoit_curl_hair'),'files')
  assert.equal(commands.humanoit_curl_hair.inputSchema.safeParse({curl:{}}).success,false)
})
test('keep length on the lock axis and store the selected contacts',()=>{
  const groom=settings('waves')
  commitCurl(groom,curlStroke(base,groups,{groups:['Right'],keepLength:true}).stroke)
  assert.deepEqual(groom.curlGuides,[2,3])
  validateGroom(groom,false)
  const roots=Float32Array.from({length:12},(_,k)=>out[Math.floor(k/3)*stride+k%3])
  const bent=style({src:out},groom,roots).out
  assert.deepEqual(bent.slice(0,2*stride),out.slice(0,2*stride))
  for(let j=1;j<N;j++){
    const i=stride*2+j*3
    const step=Math.hypot(...[0,1,2].map(d=>bent[i+d]-bent[i+d-3]))
    assert.ok(Math.abs(step-.013)<.00003)
  }
  assert.throws(()=>validateGroom({...groom,curlGuides:[1,1]},false))
})
test('fully overridden designs warn, curl exact named locks and retain importable paths',()=>{
  const src=designHair({family:'waves'}).recipe
  const design={family:'waves',locks:src.locks}
  const raw=designHair(design)
  assert.match(raw.warnings[0],/explicit/)
  assert.deepEqual(raw.recipe.locks,src.locks)
  for(const preset of Object.keys(presets)){
    const result=designHair({...design,curl:{preset,groups:['Left frame 1']}})
    assert.equal(result.curls.changed,1)
    assert.notDeepEqual(result.recipe.locks[0].points,src.locks[0].points)
    assert.deepEqual(result.recipe.locks[0].points[0],src.locks[0].points[0])
    assert.deepEqual(result.recipe.locks.slice(1),src.locks.slice(1))
    const {groom}=authorHair(result.recipe)
    assert.deepEqual(groom.curlGuides,groom.lockGroups[0].guides)
  }
})
