import assert from 'node:assert/strict'
import test from 'node:test'
import {surfaces,graph} from '../../src/portrait/eye-materials.js'
import {eyeGraph,graphFields,parameters,ramps} from '../../src/portrait/eye-graph.js'

test('the lid shader receives distinct controls for each edge and a centered blur kernel',()=>{
  const values=parameters('EyeShell',surfaces.EyeShell)
  const effects=['Blur','BlurBorder','Shadow','ShadowBorder']
  const edges=['Outer','Top','Inner','Bottom']
  for(const [i,effect] of effects.entries())for(const [j,edge] of edges.entries()){
    const name=edge+effect,idx=4*i+j
    values[name+'_Radius']=idx/16
    values[name+'_Hardness']=1-idx/16
  }
  const {radius,hardness}=ramps(values)
  assert.deepEqual(radius,Array.from({length:16},(_,i)=>i/16))
  assert.deepEqual(hardness,radius.map(x=>1-x))
  assert.equal(graph.offsets.length,16)
  for(const [x,y] of graph.offsets)assert.ok(Math.hypot(x,y)<=1)
  for(let axis=0;axis<2;axis++)assert.ok(Math.abs(graph.offsets.reduce((sum,v)=>sum+v[axis],0))<1e-9)
})

test('local and imported eye materials expose the same independent, editable fields',()=>{
  for(const [key,legacyName,count,other] of [
    ['EyeShell','M_eye_occlusion_unified',34,'LacrimalFluid'],
    ['LacrimalFluid','M_eye_lacrimal_fluid_unified',4,'EyeShell']
  ]){
    const local=surfaces[key],fields=graphFields(key,local)
    const imported={asset:'Test',parent:'/Test/'+legacyName+'.'+legacyName,parameters:{},textures:{}}
    assert.equal(fields.length,count)
    assert.deepEqual(graphFields(key,imported).map(f=>f.id),fields.map(f=>f.id))
    for(const source of [local,imported]){
      assert.equal(eyeGraph(other,source),undefined)
      for(const field of fields){
        const value=field.default===field.min?field.max:field.min
        assert.equal(parameters(key,source,{[field.id]:value})[field.id],value)
        assert.equal(parameters(key,local)[field.id],field.default)
      }
    }
    assert.equal(eyeGraph(key,{...imported,parent:imported.parent+'x'}),undefined)
  }
})
