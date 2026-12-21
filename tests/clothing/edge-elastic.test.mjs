import assert from 'node:assert/strict'
import test from 'node:test'
import {createGarment} from '../../src/clothing/wardrobe.js'
import {meshPattern} from '../../src/clothing/pattern.js'
import {decodeMotion,garmentInput} from '../../src/clothing/nedo.js'
import {drapeKey} from '../../src/clothing/drape.js'
import {solveKey} from '../../src/clothing/solve-cache.js'

// Put a closed collision surface behind the free-hanging swatch.
const anchor=Float32Array.of(0,1.3,-.5,.1,1.3,-.5,0,1.4,-.5,0,1.3,-.4)
const body={anchor,triangles:[0,2,1,0,1,3,1,2,3,2,0,3]}
function panel(id='front',width=120,elastic={enabled:true,ratio:.6,strength:.8}){
  return {id,points:[{x:0,y:0,pin:true},{x:width,y:0},{x:width,y:80,elastic},{x:0,y:80}]}
}
function part(panels=[panel()],seams=[],spacing=20){
  const item=createGarment('custom')
  Object.assign(item.pattern,{panels,seams,spacing})
  const pattern=meshPattern(item.pattern,{item})
  return {pattern,item,poses:[pattern.positions]}
}
const packet=(...parts)=>garmentInput(body,[anchor],parts).input
const total=rows=>rows.reduce((sum,row)=>sum+row[2],0)

test('free elastic sends fitted target lengths through the still and Dynamic solver packets',()=>{
  const a=part(),b=part([panel()],[],10)
  const still=packet(a)
  assert.equal(still.tacks.length,6)
  assert.ok(Math.abs(total(still.tacks)-.072)<1e-7)
  assert.ok(Math.abs(total(packet(b).tacks)-.072)<1e-7)
  for(const [i,j,target,k] of still.tacks){
    assert.notEqual(i,j)
    assert.ok(Math.abs(target-.012)<1e-7&&Math.abs(k-9.6)<1e-4)
  }
  const poses=Array(50).fill(a.pattern.positions.map((v,i)=>i%3===0?v*1.4:v))
  const {input}=garmentInput(body,Array(50).fill(anchor),[{...a,poses}])
  assert.deepEqual(input.tacks,still.tacks)
  const layers=packet(a,a)
  const n=still.fabric.length/4
  assert.deepEqual(layers.tacks.slice(6),still.tacks.map(([i,j,t,k])=>[i+n,j+n,t,k]))
})

test('welded elastic averages duplicate targets and respects pins on the opposite panel',()=>{
  const join=[{a:{panel:'front',edge:2},b:{panel:'back',edge:2}}]
  const front=panel(),back=panel('back',120,{enabled:true,ratio:1.2,strength:.4})
  const a=part([front,back],join)
  const {tacks}=packet(a)
  assert.equal(tacks.length,6)
  assert.ok(Math.abs(total(tacks)-.096)<1e-7)
  assert.ok(tacks.every(row=>row[3]===12))
  back.points[2].pin=true
  assert.equal(packet(part([front,back],join)).tacks,undefined)
  assert.equal(packet({...a,extra:a.pattern.elastic.flatMap(([i,j])=>[i,j])}).tacks,undefined)
})

test('disabled and zero-strength edges preserve the plain packet, active controls invalidate the solve cache',async()=>{
  const pack=(enabled,ratio,strength)=>packet(part([panel('front',120,{enabled,ratio,strength})]))
  const plain=pack(false,.7,1)
  assert.equal(plain.tacks,undefined)
  assert.deepEqual(pack(true,.7,0),plain)
  const jobs=[plain,pack(true,.7,1),pack(true,.8,1),pack(true,.8,.3)]
  const keys=await Promise.all(jobs.map(j=>solveKey('garment','test',JSON.stringify(j))))
  assert.equal(new Set(keys).size,jobs.length)
})

test('invalidate pre-elastic previews without replacing an authored drape or changing pinned defaults',()=>{
  const edge={elastic:{enabled:true,ratio:.6,strength:.8}}
  const item={type:'custom',regions:{},pattern:{panels:[{points:[edge]}]}}
  const cut='0123456789abcdef'
  const legacy=cut+'df7664d8',current=drapeKey(cut,item)
  assert.notEqual(current,legacy)
  for(const key of [legacy,current]){
    item.drape={key}
    assert.equal(drapeKey(cut,item),key)
    edge.elastic.ratio=.5
    assert.notEqual(drapeKey(cut,item),key)
    edge.elastic.ratio=.6
  }
  edge.pin=true
  assert.equal(drapeKey(cut,item),cut+'dddb481d')
})

test('local NeDO gathers a free hem under elastic tension',{skip:process.env.WIZARD_NEDO!=='1'},async()=>{
  const {nativeCapabilities}=await import('../../companion/native.mjs')
  const {runBake}=await import('../../services/cloth-bake.mjs')
  const {garment}=await nativeCapabilities('garment')
  assert.ok(garment.available,garment.reason)
  async function length(strength){
    const piece=part([panel('front',120,{enabled:true,ratio:.6,strength})])
    const {input,maps:[map]}=garmentInput(body,[anchor],[piece])
    const chunks=[]
    await runBake(JSON.stringify(input),AbortSignal.timeout(30000),garment.backend,chunk=>chunks.push(chunk))
    const {result,stats}=JSON.parse(Buffer.concat(chunks).toString().trim().split('\n').at(-1))
    assert.equal(stats.backend,garment.backend)
    const p=decodeMotion(result)
    assert.ok(p.every(Number.isFinite))
    return piece.pattern.elastic.reduce((sum,[a,b])=>sum+Math.hypot(
      ...[0,1,2].map(k=>p[3*map[a]+k]-p[3*map[b]+k])),0)
  }
  const plain=await length(0),gathered=await length(1)
  assert.ok(Math.abs(plain-.12)<.002)
  assert.ok(gathered>.07&&gathered<plain-.003)
})
