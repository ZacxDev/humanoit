import {test} from 'node:test'
import assert from 'node:assert/strict'
import {family} from '../../scripts/qa/match-eval/hair-family.js'

test('low gathers share editable crest, temple and fringe with deterministic loose hair',()=>{
  for(const [kind,ties] of [
    ['paired',[[-87,-82,-69],[87,-82,-69]]],
    ['single',[[0,-82,-111]]],
    ['loose',[]]
  ]){
    const {data,groom,ties:anchors}=family(kind)
    assert.deepEqual(anchors,ties)
    assert.equal(data.src.length,480*24*3)
    assert.equal(data.fibers.length,20000*24*3)
    assert.deepEqual(data.src,family(kind).data.src)
    for(const side of ['West','East'])for(const part of ['crest','temple','fringe','escape','lining','fall']){
      assert.ok(groom.lockGroups.some(g=>g.name===side+' '+part+' 0'&&g.guides.length>0))
    }
  }
})

test('moving both ties also moves the released guides',()=>{
  const {ties,data}=family('paired',{drop:96,separation:95})
  assert.deepEqual(ties,[[-95,-96,-69],[95,-96,-69]])
  assert.notDeepEqual(data.src,family('paired').data.src)
  assert.throws(()=>family('unknown'),/Unknown route/)
})

test('shared release and fringe controls keep their declared topology',()=>{
  const bun=family('single',{release:'bun',drop:59,escape:0})
  const side=family('single',{offset:78,carry:1})
  const braid=family('paired',{release:'braid',fringe:0,carry:2,drop:48})
  assert.deepEqual(bun.ties,[[0,-59,-111]])
  assert.deepEqual(side.ties,[[78,-82,-103.2]])
  assert.deepEqual(braid.ties,[[-87,-48,-69],[87,-48,-69]])
  assert.ok(!braid.groom.lockGroups.some(g=>g.name.includes('fringe')))
  assert.ok(!bun.groom.lockGroups.some(g=>g.name.includes('escape')))
  for(const hair of [bun,side,braid,family('loose',{curl:true,sweep:-1})]){
    assert.equal(hair.data.src.every(Number.isFinite),true)
    assert.equal(hair.groom.lockGroups.flatMap(g=>g.guides).length,480)
  }
})
