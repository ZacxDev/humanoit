// Exercise the actual UI with an isolated in-memory service. No traffic to
// publishers, changes to user data or real acceptance of package terms.
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {chromium} from 'playwright-core'
import {characterBase,characterPackages} from '../../services/character-catalog.mjs'
import {managed,modelRoute} from '../../services/package-catalog.mjs'

const bundle=await build({entryPoints:['src/app/character-setup.js'],write:false,bundle:true,
  loader:{'.css':'empty'},format:'iife',globalName:'setup',define:{'import.meta.env.MODE':'"test"'}})
const browser=await chromium.launch({channel:'chrome'})
const page=await browser.newPage({viewport:{width:1024,height:768}})
const errors=[]
page.on('pageerror',e=>errors.push(e.message))
page.setDefaultTimeout(5000)
try{
  const catalog=[...Object.values(characterPackages),...Object.entries(managed).map(([id,item])=>({...item,id,route:modelRoute(id)}))]
  await page.addScriptTag({content:bundle.outputFiles[0].text})
  await page.evaluate(({catalog,characterBase})=>{
    const present=[],installed=[]
    window.missingExtras=()=>{
      installed.length=0
      window.failFace=true
      window.retry=setup.characterSetup({startup:true})
    }
    window.posts=[]
    window.fetch=async(url,init)=>{
      // Older Companion releases may offer a separate local import. Setup
      // must work with either response and never schedule that import.
      if(url===characterBase)return Response.json({present,installed,canImport:posts.length?true:undefined})
      const item=catalog.find(x=>x.route===url)
      if(!item||init.method!=='POST'||init.headers['X-Humanoit']!==item.revision)throw Error('Unexpected request')
      posts.push(item.id)
      if(posts.length===2)return new Promise((_,reject)=>{
        init.signal.addEventListener('abort',()=>reject(init.signal.reason),{once:true})
      })
      const lines=[{bytes:0}]
      if(posts.length===3)lines.push({error:'Interrupted test transfer'})
      else if(window.failFace&&item.id==='face')lines.push({error:'Landmark download failed'})
      else{
        if(item.outputs)present.push(...item.outputs)
        else installed.push(item.id)
        lines.push({bytes:item.bytes,verified:true})
      }
      return new Response(lines.map(x=>JSON.stringify(x)+'\n').join(''),{headers:{'Content-Type':'application/x-ndjson'}})
    }
    window.result=setup.characterSetup()
  },{catalog,characterBase})
  const dialog=page.getByRole('dialog')
  const download=dialog.getByRole('button',{name:'Download',exact:true})
  await download.waitFor()
  assert.equal(await dialog.locator('li').count(),catalog.length)
  assert.ok(await download.isEnabled())
  assert.match(await dialog.innerText(),/Python/)
  assert.doesNotMatch(await dialog.innerText(),/Oodle|Studio hairstyles|Standing motion|Material settings/i)
  assert.doesNotMatch(await dialog.innerText(),/C\+\+17/)
  assert.doesNotMatch(await dialog.innerText(),/\.wasm|solver files|PrivateAssets/i)
  assert.equal(await dialog.locator('input,li a,li button,li details').count(),0)
  assert.deepEqual(await page.evaluate(()=>posts),[])
  await download.click()
  await page.waitForFunction(()=>posts.length===2)
  assert.equal(await dialog.getByRole('progressbar').count(),1)
  await dialog.getByRole('button',{name:'Cancel',exact:true}).click()
  await dialog.getByText(/Cancelled/).waitFor()
  assert.equal(await dialog.locator('li').count(),catalog.length-1)
  await download.click()
  await dialog.getByText('Interrupted test transfer').waitFor()
  assert.equal(await dialog.locator('li').count(),catalog.length-1)
  await download.click()
  await dialog.waitFor({state:'detached'})
  const result=await page.evaluate(()=>window.result)
  assert.equal(result.coreReady,true)
  assert.equal(result.ready,true)
  assert.equal(result.installed,true)
  assert.deepEqual(await page.evaluate(()=>posts),['body','head','head',...catalog.slice(1).map(x=>x.id)])
  await page.evaluate(()=>missingExtras())
  await download.click()
  await dialog.getByText(/Landmark download failed/).waitFor()
  assert.deepEqual(await page.evaluate(n=>posts.slice(-n),Object.keys(managed).length),Object.keys(managed))
  assert.equal(await dialog.locator('li').count(),1)
  await dialog.getByRole('button',{name:'Open editor'}).click()
  const partial=await page.evaluate(()=>window.retry)
  assert.equal(partial.coreReady,true)
  assert.equal(partial.ready,false)
  assert.deepEqual(partial.verified,Object.keys(managed).filter(id=>id!=='face'))
  assert.deepEqual(errors,[])
  console.log('One action installs the full catalog. Cancellation, interrupted transfer, verified reuse and complete readiness passed.')
}finally{await browser.close()}
