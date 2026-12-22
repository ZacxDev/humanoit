import test from 'node:test'
import assert from 'node:assert/strict'
import {BufferGeometry,Float32BufferAttribute,Uint16BufferAttribute,Vector3} from 'three'
import {rig} from '../../scripts/qa/shape.mjs'
import {project,calculate} from '../../src/app/models.js'
import {skinSurface} from '../../src/studio/rig-export.js'
import {createGarment} from '../../src/clothing/wardrobe.js'
import {compactGarment,garmentMaterials} from '../../src/clothing/export.js'
import {damageRecord} from '../../src/clothing/damage-test.js'
import {growDamage} from '../../src/clothing/knit-damage.js'
import {neutralState} from '../../src/rig/schema.js'
import {stockingBinder,neutralStockings,visibleGarments,garmentReport} from '../../src/rig/garments.js'

function setup(){
  const body={anchor:new Float32Array(9),baseIndex:[1,2,1,0]}
  const surface=new BufferGeometry(),geometry=new BufferGeometry()
  // UV-split copies of body point 1 carry the same final palette.
  surface.setAttribute('skinIndex',new Uint16BufferAttribute([4,1,0,0, 5,6,0,0, 4,1,0,0, 2,1,0,0],4))
  surface.setAttribute('skinWeight',new Float32BufferAttribute([.5,.5,0,0, .5,.5,0,0, .5,.5,0,0, .5,.5,0,0],4))
  geometry.setAttribute('position',new Float32BufferAttribute(new Float32Array(15),3))
  const shell={count:4,baseVertex:[0,1,2,3,3],support:{
    primary:[0,0,1,2],other:[0,1,0,1],third:[0,2,1,2],
    wB:[0,.25,.5,.5],wC:[0,.5,0,0],derived:[0,0,1,1]
  }}
  return {geometry,shell,bind:stockingBinder(body,surface,7)}
}

test('neutral body supports resolve toe bridges and nested cuff cuts before four-weight reduction',()=>{
  const {geometry,shell,bind}=setup()
  bind(geometry,shell)
  const {skinIndex,skinWeight}=geometry.attributes
  const ids=i=>Array.from(skinIndex.array.slice(i*4,i*4+4))
  const weights=i=>Array.from(skinWeight.array.slice(i*4,i*4+4))
  assert.deepEqual(ids(0),[1,2,0,0])
  assert.deepEqual(ids(1),[1,5,6,2])
  assert.deepEqual(ids(3),[1,2,5,6])
  // Full untrimmed support yields .3125, .21875, .1875 and .1875.
  for(const [i,v] of [10,7,6,6].entries())assert.ok(Math.abs(weights(3)[i]-v/29)<1e-6)
  assert.deepEqual(ids(3),ids(4))
  assert.deepEqual(weights(3),weights(4))
})

test('missing neutral support fails explicitly instead of attaching a garment to the root',()=>{
  const {geometry,shell,bind}=setup()
  shell.support.primary[0]=19
  assert.throws(()=>bind(geometry,shell),/missing from the exported body/)
  assert.throws(()=>bind(geometry,{...shell,support:null}),/unrefined/)
})

test('worn imported GLBs have stable slot IDs and cannot disappear from a neutral rig',()=>{
  const slots=visibleGarments({look:{bottom:'custom',outer:'none',head:'custom'}})
  assert.deepEqual(slots.map(item=>item.id),['import:bottom','import:head'])
  assert.throws(()=>garmentReport(slots,[slots[0]],'neutral'),/Imported head/)
  assert.equal(garmentReport(slots,slots,'neutral').omitted.length,0)
  assert.deepEqual(visibleGarments({look:{clothing:false,outer:'custom'}}),[])
})

test('report uses actual layer IDs, ignores hidden layers and records omissions',()=>{
  const item=createGarment('stocking'),loose=createGarment('skirt'),hidden=createGarment('stocking')
  item.name=loose.name='Teeth'
  hidden.visible=false
  const state={look:{},wardrobe:{items:[item,loose,hidden]}}
  const visible=visibleGarments(state)
  assert.deepEqual(visible,[item,loose])
  state.look.clothing=false
  assert.deepEqual(visibleGarments(state),[])
  const {included,omitted}=garmentReport(visible,[{...item,inactiveMarks:2},item],'neutral')
  assert.equal(included.length,1)
  assert.equal(included[0].id,item.id)
  assert.equal(included[0].inactiveMarks,2)
  assert.equal(omitted[0].id,loose.id)
  assert.equal(garmentReport(visible,[item,loose],'multi').included.length,2)
  assert.throws(()=>garmentReport(visible,[],'multi'),/Missing stocking/)
  assert.throws(()=>garmentReport(visible,[],'neutral'),/Missing stocking/)
  assert.throws(()=>garmentReport(visible,[],'posed'),/Missing stocking/)
})

test('fresh neutral stockings follow the fitted body, respect layer order and normalize seam copies',async()=>{
  const body=await rig(),frame=calculate(body,neutralState(project('asian')))
  const surface=new BufferGeometry()
  skinSurface(surface,body,frame)
  const bind=stockingBinder(body,surface,body.jointNames.length)
  const lower=createGarment('stocking'),upper=createGarment('stocking'),seen=[]
  upper.name='Fitted body'
  let original
  neutralStockings(body,frame,[upper,createGarment('ribbon'),lower],(item,mesh,shell,inactiveMarks)=>{
    const copy=mesh.geometry.clone()
    bind(copy,shell)
    const {skinWeight,skinIndex}=copy.attributes
    assert.equal(skinWeight.count,shell.baseVertex.length)
    assert.ok(shell.wrap.size>0)
    for(let i=0;i<skinWeight.array.length;i+=4){
      const w=skinWeight.array
      assert.ok(Math.abs(w[i]+w[i+1]+w[i+2]+w[i+3]-1)<1e-5)
    }
    for(const [id,alias] of shell.wrap){
      for(const a of [skinIndex.array,skinWeight.array])assert.deepEqual(a.slice(4*id,4*id+4),a.slice(4*alias,4*alias+4))
    }
    assert.equal(mesh.geometry.attributes.skinWeight,undefined)
    seen.push({id:item.id,offset:shell.collision.left})
    if(item===lower){
      const i=shell.part.findIndex((p,i)=>shell.keys[p]==='leg'&&shell.ref[i*3+1]>.3&&shell.ref[i*3+1]<.35)
      const center=new Vector3().fromArray(shell.ref,3*i)
      const [mark]=growDamage(shell,[],{center,region:'leg',index:i})
      upper.damageBake=damageRecord([mark,{...mark,id:2,point:[center.x,.86,center.z]}])
      original=structuredClone(upper)
    }else{
      assert.equal(inactiveMarks,1)
      assert.ok(shell.attrs.damage.some(value=>value===1))
      assert.ok(compactGarment(copy))
      assert.ok(copy.index.count<shell.restFaces.length)
      const fabrics=garmentMaterials()
      try{
        const originalIndex=copy.index.array.slice()
        const mats=fabrics.knit(mesh.material,copy,{resolution:512,shell,item,name:item.name})
        assert.ok(mats.every(m=>m.map&&m.normalMap&&m.roughnessMap&&m.metalnessMap&&m.opacity===1))
        assert.deepEqual(Object.keys(copy.attributes).sort(),['normal','position','skinIndex','skinWeight','tangent','uv'])
        assert.equal(copy.index.count,originalIndex.length)
        for(let j=0;j<originalIndex.length;j++){
          const src=originalIndex[j],dst=copy.index.array[j]
          for(let k=0;k<4;k++){
            assert.equal(copy.attributes.skinIndex.array[4*dst+k],skinIndex.array[4*src+k])
            assert.equal(copy.attributes.skinWeight.array[4*dst+k],skinWeight.array[4*src+k])
          }
        }
      }finally{fabrics.dispose()}
    }
    copy.dispose()
  })
  assert.deepEqual(seen.map(x=>x.id),[lower.id,upper.id])
  assert.ok(seen[1].offset>seen[0].offset)
  assert.deepEqual(upper,original)
  surface.dispose()
})
