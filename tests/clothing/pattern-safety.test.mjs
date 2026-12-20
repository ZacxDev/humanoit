import assert from 'node:assert/strict'
import test from 'node:test'
import {meshPattern,sampleEdge,splitEdge,validateGathers,validatePattern} from '../../src/clothing/pattern.js'
import {createGarment,normalizeWardrobe,packWardrobe} from '../../src/clothing/wardrobe.js'
import {checkWardrobeSize} from '../../src/clothing/wardrobe-size.js'

const panel=(id,w)=>({id,points:[{x:0,y:0},{x:w,y:0},{x:w,y:80},{x:0,y:80}]})
function gathered(width,count){
  return {kind:'custom',spacing:12,pins:[],
    panels:[{...panel('cap',width),spacing:6},panel('band',width*2/3)],
    seams:[{a:{panel:'cap',edge:0},b:{panel:'band',edge:0},ease:{side:'a',count,reach:45}}]}
}

test('hidden gathered layers cannot be saved with incompatible panel or garment spacing',()=>{
  const item=createGarment('custom',{visible:false,pattern:gathered(90,3)})
  const wardrobe={items:[item],selected:item.id}
  const {pattern}=item
  const roundTrip=()=>normalizeWardrobe(JSON.parse(JSON.stringify(checkWardrobeSize(wardrobe).data)))
  assert.equal(roundTrip().items[0].pattern.panels[0].spacing,6)
  delete pattern.panels[0].spacing
  assert.throws(()=>validateGathers(pattern),/Reduce spacing/)
  assert.throws(()=>packWardrobe(wardrobe),/Reduce spacing/)
  assert.throws(()=>checkWardrobeSize(wardrobe),/Reduce spacing/)
  pattern.spacing=7
  assert.deepEqual(roundTrip().items[0].pattern,pattern)
  pattern.pleats={count:16}
  assert.throws(()=>packWardrobe(wardrobe),/pleats/)
})

test('tack endpoints use the true quadratic boundary between outline samples',()=>{
  const cap=panel('cap',100)
  Object.assign(cap.points[0],{cx:50,cy:-100})
  const a={panel:'cap',...sampleEdge(cap,0,.25)},b={panel:'cap',x:50,y:50}
  const pattern={kind:'custom',spacing:8,panels:[cap],pins:[],seams:[],tacks:[{a,b}]}
  assert.equal(meshPattern(pattern).tacks.length,1)
  a.y+=.1
  assert.ok(validatePattern(pattern))
  a.y-=.2
  assert.throws(()=>validatePattern(pattern),/tack endpoint/)
  cap.points[0].cy=100
  Object.assign(a,sampleEdge(cap,0,.25))
  assert.ok(validatePattern(pattern))
  a.y-=.1
  assert.throws(()=>validatePattern(pattern),/tack endpoint/)
})

test('splitting a gathered seam preserves folds or refuses the edit before changing either span',()=>{
  for(const id of ['cap','band']){
    const pattern=gathered(240,1),original=structuredClone(pattern)
    assert.throws(()=>splitEdge(pattern,id,0,.5),/fold/)
    assert.deepEqual(pattern,original)
    pattern.seams[0].ease.count=3
    splitEdge(pattern,id,0,.125)
    assert.ok(validatePattern(pattern))
    assert.deepEqual(pattern.seams.map(s=>s.ease.count),[1,2])
    assert.ok(meshPattern(pattern).seams.length)
  }
})
