// COMPANION_BROWSER=1 node --test tests/companion/pack-update.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {createServer} from 'node:http'
import {readFile} from 'node:fs/promises'
import {build} from 'esbuild'
import {chromium} from 'playwright-core'

if(process.env.COMPANION_BROWSER==='1')test('the first editor load after an upgrade uses the new package worker',async t=>{
  const control=await readFile('src/platform/web/pack-control.js')
  let worker="self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()))"
  const server=createServer((req,res)=>{
    res.setHeader('Cache-Control','no-store')
    if(req.url==='/')return res.writeHead(200,{'Content-Type':'text/html'}).end('<title>Test</title>')
    res.writeHead(200,{'Content-Type':'text/javascript'}).end(req.url==='/control.js'?control:worker)
  }).listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  const browser=await chromium.launch({channel:'chrome'})
  t.after(()=>browser.close())
  const page=await browser.newPage()
  await page.goto('http://127.0.0.1:'+server.address().port)
  await page.evaluate(async()=>{
    const {controlPack}=await import('/control.js')
    await controlPack()
  })
  worker=(await build({entryPoints:['src/platform/web/worker.js'],bundle:true,format:'esm',write:false})).outputFiles[0].contents
  await page.reload()
  const result=await page.evaluate(async()=>{
    const {controlPack}=await import('/control.js')
    const sw=navigator.serviceWorker,old=sw.controller
    await controlPack()
    const current=sw.controller
    const registration=await sw.getRegistration()
    await controlPack()
    return [!!old,old!==current,current===registration.active,current===sw.controller,current.state]
  })
  assert.deepEqual(result,[true,true,true,true,'activated'])
})
