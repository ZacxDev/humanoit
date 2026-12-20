import test from 'node:test'
import assert from 'node:assert/strict'
import {createGarment,normalizeWardrobe,packWardrobe} from '../../src/clothing/wardrobe.js'
import {apparelBindings,apparelHints,bindApparel,ensureApprovedOutfit} from '../../src/wizard/apparel-binding.js'

function setup(){
  const skirt=createGarment('skirt',{id:'skirt'})
  const shirt=createGarment('sandTop',{id:'shirt'})
  const s={engine:'epic',wardrobe:{items:[shirt,skirt]},look:{clothing:true,lightAngle:15,fillPower:70}}
  const ctx={s}
  const piece={id:'apparel-1',title:'Skirt',status:'working'}
  const parent={id:'clothing',title:'Clothing',status:'working'}
  const nodes={previews:{id:'previews',outputs:{'dressed-front':'f','dressed-side':'s'}},clothing:parent,[piece.id]:piece}
  const read=(node=piece,ids=[skirt.id])=>apparelBindings(ctx,nodes)(node,ids)
  return {ctx,nodes,piece,parent,s,skirt,shirt,read}
}

test('bindings track actual surfaces, illumination, occlusion, fit, references and layer order',async()=>{
  const {s,shirt,skirt,nodes,read,piece}=setup()
  const initial=await read()
  const both=await read(piece,['shirt','skirt'])
  assert.deepEqual(await read(piece,['skirt','shirt']),both,'MCP list order cannot fake an edit')
  for(const [obj,key,val] of [
    [shirt.regions.whole.material,'color','#112233'],[skirt.regions.whole.material,'normalMap','data:image/png;base64,eA=='],
    [s,'pose','rest'],[s,'targets',{waist:1}],[s,'head',{scale:1.1}],[s.look,'groom',{cut:'new'}],
    [s.look,'lightAngle',20],[s.look,'fillPower',60],[s.look,'keyFlag',true],[s.look,'point1Power',20],
    [s.look,'backdrop','#112233'],[nodes.previews.outputs,'dressed-side','replacement']
  ]){
    const old=obj[key]
    obj[key]=val
    assert.notEqual((await read()).stamp,initial.stamp,key)
    if(old===undefined)delete obj[key]
    else obj[key]=old
  }
  skirt.region='hem'
  skirt.name='My skirt'
  s.wardrobe.selected='shirt'
  s.look={fillPower:70,lightAngle:15,clothing:true}
  assert.deepEqual(await read(),initial)
  s.wardrobe=normalizeWardrobe(JSON.parse(JSON.stringify(packWardrobe(s.wardrobe))))
  assert.deepEqual(await read(),initial,'saved and reopened')
  s.wardrobe.items.reverse()
  assert.notEqual((await read()).stamp,initial.stamp)
})

test('a new outer layer invalidates pending images, while an approved inner layer remains reusable',async()=>{
  const {ctx,nodes,piece,shirt,skirt,read}=setup()
  shirt.visible=false
  const before=await read()
  piece.apparel={...before,verdict:'PASS',proofs:[{kind:'detail'}]}
  shirt.visible=true
  const after=await read()
  assert.notEqual(after.stamp,before.stamp)
  assert.equal(after.dependencyStamp,before.dependencyStamp)
  const polled={...nodes}
  await apparelHints(ctx,polled)
  assert.equal(polled[piece.id].apparel.verdict,'UNVERIFIED')
  assert.equal(polled[piece.id].apparel.proofs[0].stale,true)
  assert.equal(piece.apparel.verdict,'PASS')
  assert.equal(piece.apparel.proofs[0].stale,undefined)
  piece.status='approved'
  await bindApparel(ctx,nodes,{nodeId:'clothing',type:'acceptDraft'})
  skirt.regions.whole.material.color='#113355'
  await assert.rejects(bindApparel(ctx,nodes,{nodeId:'clothing',type:'acceptDraft'}),/changed after approval/)
})

test('reject missing or hidden layers, flag legacy appearances and keep previews available before baking',async()=>{
  const {ctx,s,nodes,piece,skirt,read,parent}=setup()
  await assert.rejects(read(piece,['missing']),/Show/)
  await assert.rejects(read(parent,['skirt']),/all visible/)
  s.look.clothing=false
  await assert.rejects(read(),/Show/)
  s.look.clothing=true
  skirt.visible=false
  await assert.rejects(read(),/Show/)
  skirt.visible=true
  piece.apparel=await read()
  const check=type=>bindApparel(ctx,nodes,{nodeId:piece.id,type})
  await check('acceptDraft')
  await assert.rejects(check('approve'),/Bake/)
  ctx.motion={active:true}
  await assert.rejects(check('fitPreview'),/idle/)
  ctx.motion.active=false
  s.wardrobe.items=[]
  for(const change of [{skirt:true},{stockings:80},{head:'scarf'},{bottom:'trousers'},{outer:'custom'}]){
    s.attachments={outer:{id:'mesh'}}
    s.look={clothing:true,...change}
    assert.equal((await read(parent,[])).legacyClothing,true)
  }
})

test('the final approval check protects both signed reviews and explicitly accepted drafts',async()=>{
  const {ctx,s,nodes,parent,shirt,read}=setup()
  s.wardrobe.items=[shirt]
  parent.status='approved'
  await ensureApprovedOutfit(ctx,nodes) // pre-gate project
  for(const draft of [false,true]){
    parent.apparel={...await read(parent,['shirt']),draft}
    await ensureApprovedOutfit(ctx,nodes)
    s.look.keyPower=40
    await assert.rejects(ensureApprovedOutfit(ctx,nodes),/Outfit changed after approval/)
    delete s.look.keyPower
    shirt.visible=false
    await assert.rejects(ensureApprovedOutfit(ctx,nodes),/Show/)
    shirt.visible=true
  }
})
