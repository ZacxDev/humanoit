// PORT=5848 node scripts/qa/lashes.mjs
// Add --baseline only to test a server running the old six-image implementation.
// The project and WebGL readbacks stay in memory. No exports or screenshots.
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {studio} from './material-mode.mjs'

const port=process.env.PORT||5848
const url='http://127.0.0.1:'+port+'/editor?qa=1&preset=asian&motion=off&tab=Hair&tool=Brows%20%26%20lashes&focus=eyes'
const types=['ShortSparse','ShortFine','ShortThin','LongSlightCurl','LongCurl','LongThickCurl']
const shape=['UpperLength','LowerLength','FibreWidth','Curl','Fan','Clumping']
const materials=['Melanin','Redness','Roughness']
const errors=[],requests=[]
const browser=await chromium.launch({channel:'chrome'})
const p=await browser.newPage({viewport:{width:1360,height:1080},deviceScaleFactor:1})
p.on('pageerror',e=>errors.push(e.message))
p.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
p.on('request',r=>{
  const match=new URL(r.url()).pathname.match(/\/head-material\/([^/]+)\.png$/)
  if(match)requests.push(match[1])
})

const panel=p.locator('.lash-panel')
const state=()=>p.evaluate(()=>({type:forma.s.head.lashes,...forma.s.look.creatorLashes}))
const button=name=>p.getByRole('button',{name,exact:true})
async function wait(){
  await p.waitForFunction(()=>window.forma?.model&&!forma.loading&&document.documentElement.dataset.ready==='true')
  await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
}
async function click(locator){
  await locator.click()
  await wait()
}
const history=forward=>click(button(forward?'Redo (⇧⌘Z)':'Undo (⌘Z)'))
async function select(type){
  await click(panel.locator('[data-lash="'+type+'"]'))
  assert.equal((await state()).type,type)
  assert.equal(await panel.locator('[data-lash][aria-pressed=true]').getAttribute('data-lash'),type)
}
async function toggle(){
  const was=(await state()).bEnableGrooms
  await click(panel.getByText('Enable grooms',{exact:true}))
  assert.equal((await state()).bEnableGrooms,!was)
}

// Compare the actual contribution of the visible lashes to the viewport.
// Hiding just this mesh avoids counting pixels affected by other head edits.
async function sample(){
  const {enabled,groom,cards,pixels,hash}=await p.evaluate(async()=>{
    const {stage,s}=forma,group=stage.figure.portrait.group
    const fibres=group.getObjectByName('Articulated lashes'),plane=group.getObjectByName('Eyelash cards')
    const groom=fibres.visible,cards=plane.visible,enabled=s.head.lashes!=='none'
    if(!enabled||groom===cards)return {enabled,groom,cards}
    const obj=groom?fibres:plane,gl=stage.renderer.getContext()
    const width=gl.drawingBufferWidth,height=gl.drawingBufferHeight
    function frame(){
      const bytes=new Uint8Array(width*height*4)
      stage.render()
      gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,bytes)
      return bytes
    }
    let blank
    try{obj.visible=false;blank=frame()}finally{obj.visible=true}
    const delta=frame()
    let pixels=0
    for(let i=0;i<delta.length;i+=4){
      for(let k=i;k<i+3;k++)delta[k]-=blank[k]
      delta[i+3]=0
      if(delta[i]||delta[i+1]||delta[i+2])pixels++
    }
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',delta))).join('.')
    return {enabled,groom,cards,pixels,hash}
  })
  const {bEnableGrooms}=await state()
  assert.equal(groom,enabled&&bEnableGrooms)
  assert.equal(cards,enabled&&!bEnableGrooms)
  if(enabled)assert.ok(pixels>25,'Visible lashes must affect the rendered face')
  return hash
}

async function endpoints(ids){
  for(const key of ids){
    const range=panel.locator('[data-control="'+key+'"] input[type=range]')
    const initial=await state()
    await range.press('Home');await wait()
    assert.equal((await state())[key],0,key)
    const low=await sample()
    await range.press('End');await wait()
    assert.equal((await state())[key],1,key)
    assert.notEqual(await sample(),low,key+' should affect rendered lashes')
    await history(false)
    if(initial[key]!==0)await history(false)
    assert.deepEqual(await state(),initial)
  }
}
async function colors(){
  const dye=panel.getByLabel('Dye color',{exact:true})
  const before=await sample()
  await dye.fill('#c12b95');await wait()
  assert.equal(await dye.inputValue(),'#c12b95')
  assert.notEqual(await sample(),before)
  await click(button('Reset dye color'))
  assert.deepEqual((await state()).DyeColor,[1,1,1,1])
  assert.equal(await sample(),before)
  const pad=panel.getByRole('group',{name:'Melanin and redness'})
  await pad.scrollIntoViewIfNeeded()
  const {x,y,width,height}=await pad.boundingBox()
  await p.mouse.move(x+.1*width,y+.2*height);await p.mouse.down()
  await p.mouse.move(x+.6*width,y+.8*height,{steps:4})
  await p.mouse.up();await wait()
  const after=await state(),changed=await sample()
  assert.ok(Math.abs(after.Melanin-.6)<.015&&Math.abs(after.Redness-.8)<.015)
  assert.notEqual(changed,before)
  await history(false);assert.equal(await sample(),before)
  await history(true);assert.deepEqual(await state(),after)
  assert.equal(await sample(),changed)
  await history(false)
}
async function roundTrip(){
  const custom=await state(),rendered=await sample()
  const project=await p.evaluate(async()=>{
    const {bundle}=await import('/src/app/storage.js')
    return Array.from(await bundle(forma.snapshot(true)))
  })
  await select('none')
  assert.equal(await p.evaluate(bytes=>forma.importDocument(
    new File([new Uint8Array(bytes)],'lashes.humanoit')),project),true)
  await wait()
  assert.deepEqual(await state(),custom)
  assert.equal(await sample(),rendered)
}

try{
  await p.goto(url);await wait();await studio(p)
  assert.deepEqual(await panel.locator('[data-lash]').evaluateAll(nodes=>nodes.map(n=>n.dataset.lash)),['none',...types,'default'])
  await click(button('Frame eyelashes'))
  await select('none')
  await sample()
  assert.equal(await panel.locator('input').count(),0)
  await select('default')
  assert.equal(await panel.locator('input[type=checkbox]').count(),0)
  const natural=await sample()
  for(const groom of [true,false]){
    if(!groom)await toggle()
    const images=[]
    for(const id of types){
      await select(id)
      assert.equal((await state()).bEnableGrooms,groom)
      images.push(await sample())
    }
    assert.equal(new Set([natural,...images]).size,7)
    await select(types[0]);assert.equal(await sample(),images[0])
    await select(types.at(-1));assert.equal(await sample(),images.at(-1))
    const keys=groom?[...shape,...materials]:materials
    assert.equal(await panel.locator('input[type=range]').count(),keys.length)
    await endpoints(keys)
    await colors()
    console.log(groom?'Strands':'Cards','passed shape selection, sliders, color, picker, undo and redo')
  }
  await panel.getByLabel('Dye color',{exact:true}).fill('#2373df');await wait()
  await panel.locator('[data-control=Redness] input[type=range]').press('End');await wait()
  await roundTrip()
  await toggle()
  await panel.locator('[data-control=Clumping] input[type=range]').press('End');await wait()
  await roundTrip()
  console.log('Custom lash settings and rendered pixels matched after both project reloads')
  await toggle()
  await select('default')
  assert.equal((await state()).bEnableGrooms,true)
  assert.deepEqual(errors,[])
  const expected=process.argv.includes('--baseline')?[...types].sort():[]
  assert.deepEqual(requests.sort(),expected)
}finally{await browser.close()}
