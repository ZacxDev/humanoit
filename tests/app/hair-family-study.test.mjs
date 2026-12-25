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
