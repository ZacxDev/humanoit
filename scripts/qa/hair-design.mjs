// Isolated QA character on a local dev backend with installed packages.
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
const browser=await chromium.launch({channel:'chrome'})
try{
  const page=await browser.newPage()
  page.on('pageerror',e=>console.error(e.message))
  await page.goto((process.env.HUMANOIT_URL||'http://127.0.0.1:5848')+'/editor.html?qa=1&preset=asian&tab=Hair&tool=Hairstyle&motion=off')
  await page.waitForFunction(()=>window.humanoit&&!humanoit.loading)
  const state=await page.evaluate(async()=>{
    const {runEditorCommand}=await import('/src/automation/editor.js')
    const call=(name,input,files=true)=>runEditorCommand(humanoit,'control','humanoit_'+name,input,{files})
    const design={family:'bob',part:4,front:[[0,-108,105]]}
    const before=humanoit.undo.length
    const refused=async f=>{try{await f();return false}catch{return true}}
    const denied=await refused(()=>call('design_hair',{design},false))
    const {proposal}=await call('design_hair',{design})
    const pending=humanoit.undo.length
    const apply=()=>call('apply_hair_design',{proposal})
    const {revision,groups,visible}=await apply()
    const replay=await refused(apply)
    const group=groups[0]
    const measure=(groups,files=true)=>call('measure_hair_guides',{groups},files)
    const measured=await measure([group])
    if(measured.locks.length!==1||measured.locks[0].name!==group||measured.locks[0].points.length!==24||
        !await refused(()=>measure(['Missing']))||!await refused(()=>measure([group],false)))throw Error('Guide inspection failed.')
    const fit=()=>call('fit_hair_groups',{revision,groups:[group],adjust:{lower:12,drop:8}})
    await fit()
    const stale=await refused(fit)
    const {look}=humanoit.s
    const hits=look.groom.edits.at(-1).hits
    const scoped=hits.every(([id])=>look.groom.lockGroups[0].guides.includes(id))
    const after=humanoit.undo.length
    await humanoit.travel(-1)
    const undone=!humanoit.s.look.groom.edits.some(e=>e.op==='Shape')
    const {current}=await call('list_hairstyles',{})
    const curl=()=>call('curl_hair',{expected:current.revision,curl:{groups:[group],preset:'hollywood'}})
    const result=await curl()
    const curled=result.changed===1&&humanoit.s.look.groom.curlGuides.every(id=>look.groom.lockGroups[0].guides.includes(id))
    const curlStale=await refused(curl)
    await humanoit.travel(-1)
    const curlUndone=!humanoit.s.look.groom.curlGuides
    return {denied,replay,stale,scoped,visible,undone,curled,curlStale,curlUndone,preview:pending-before,edits:after-before}
  })
  console.log(state)
  assert.deepEqual(state,{denied:true,replay:true,stale:true,scoped:true,visible:true,undone:true,curled:true,curlStale:true,curlUndone:true,preview:0,edits:2})
}finally{await browser.close()}
