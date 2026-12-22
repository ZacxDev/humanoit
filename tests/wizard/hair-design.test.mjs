import test from 'node:test'
import assert from 'node:assert/strict'
import {wizardInstructions} from '../../src/wizard/handoff.js'
import {dispatchWizard} from '../../src/automation/wizard.js'

test('hair handoff and poll match the active node and available grants',async()=>{
  const instructions=await wizardInstructions(crypto.randomUUID(),'http://127.0.0.1:5986',{enabled:false})
  assert.match(instructions,/humanoit_design_hair/)
  assert.match(instructions,/face-facing edges/)
  assert.match(instructions,/--review/)
  assert.match(instructions,/--wizard/)
  assert.match(instructions,/humanoit_curl_hair/)
  assert.match(instructions,/--curl-probe/)
  assert.match(instructions,/reference-hair\.py/)
  assert.match(instructions,/humanoit_measure_hair_guides/)
  const state={started:true,nodes:{previews:{status:'approved',outputs:{'hair-front':'a','hair-side':'b'}},hair:{status:'working'}}}
  const read=async files=>(await dispatchWizard(async()=>({state}),{},'humanoit_wizard_poll',{},
    {guard(){},files,signal:new AbortController().signal})).state.nodes.hair.nextStep
  assert.match((await read(true)).action,/humanoit:\/\/hair/)
  assert.match((await read(true)).action,/cheek level/)
  assert.match((await read(false)).action,/file access/)
  state.nodes.hair.job='fitHair'
  assert.match((await read(true)).action,/Wait/)
  state.paused=true
  assert.equal(await read(true),undefined)
  assert.equal(state.nodes.hair.nextStep,undefined)
})
