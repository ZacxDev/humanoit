import test,{after} from 'node:test'
import assert from 'node:assert/strict'
import {randomBytes,randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {mkdtemp,rm} from 'node:fs/promises'
import {webServer} from '../../deploy/web.mjs'
import {usageRoutes,usageStore} from '../../deploy/usage.mjs'

const site='https://humanoit.dev'
const password=randomBytes(32).toString('hex')
const day=86400000
const start=Date.parse('2026-12-15T23:59:59.000Z')

// Windows keeps a SQLite file locked until the last server closes.
// Test hooks run in registration order. Retire the folders after all of them.
const folders=[]
after(async()=>{
  for(const folder of folders)await rm(folder,{recursive:true,force:true})
})

test('distinct browsers per stage, UTC rollover, quiet days, rolling windows and restart',async t=>{
  const folder=await mkdtemp(join(tmpdir(),'humanoit-counts-'))
  folders.push(folder)
  const file=join(folder,'test.sqlite')
  let time=start
  let db=usageStore(file,()=>time)
  t.after(()=>db?.close())
  const [a,b,c]=[randomUUID(),randomUUID(),randomUUID()]
  db.record(a,'visit')
  db.record(a,'visit')
  db.record(b,'active')
  db.record(b,'ready')
  db.record(b,'active')
  db.record(c,'ready')
  assert.deepEqual(db.report().daily,[{day:'2026-12-15',visitors:3,newVisitors:3,
    returningVisitors:0,ready:2,active:1,newActive:1,returningActive:0}])
  db.close()
  db=null
  time+=1000
  db=usageStore(file,()=>time)
  db.record(a,'ready')
  db.record(a,'active')
  db.record(b,'active')
  db.record(b,'visit')
  assert.deepEqual(db.report().daily[0],{day:'2026-12-16',visitors:2,newVisitors:0,
    returningVisitors:2,ready:2,active:2,newActive:1,returningActive:1})
  time+=6*day
  db.record(a,'visit')
  const report=db.report()
  assert.equal(report.daily.length,8)
  assert.equal(report.daily[1].visitors,0)
  assert.deepEqual(report.week,{visitors:2,ready:2,active:2})
  assert.deepEqual(report.month,{visitors:3,ready:3,active:2})
  time+=23*day
  assert.deepEqual(db.report().month,{visitors:2,ready:2,active:2})
  time+=day
  assert.deepEqual(db.report().month,{visitors:1,ready:0,active:0})
  assert.deepEqual(db.report().all,{visitors:3,ready:3,active:2})
})

async function serve(t,config){
  const server=webServer(undefined,undefined,config)
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>new Promise(resolve=>server.close(resolve)))
  return (path,init)=>fetch('http://127.0.0.1:'+server.address().port+path,init)
}

function signIn(request,secret=password,origin=site){
  return request('/usage/login',{method:'POST',redirect:'manual',headers:{Origin:origin},
    body:new URLSearchParams({password:secret})})
}
async function signedIn(request){
  const res=await signIn(request)
  assert.equal(res.status,303)
  assert.equal(res.headers.get('location'),'/usage/')
  const cookie=res.headers.get('set-cookie')
  assert.match(cookie,/Path=\/usage\/; Secure; HttpOnly; SameSite=Lax; Max-Age=2592000/)
  assert(!cookie.includes(password))
  return {Cookie:cookie.split(';')[0]}
}

test('sessions persist across restart, expire after 30 days and can be revoked',async t=>{
  const folder=await mkdtemp(join(tmpdir(),'humanoit-session-'))
  folders.push(folder)
  let time=start
  const config={file:join(folder,'counts.sqlite'),password,now:()=>time}
  const request=await serve(t,config)
  const auth=await signedIn(request)
  const reopened=await serve(t,config)
  const status=async(server,headers=auth)=>(await server('/usage/report.json',{headers})).status
  time+=30*day-1
  assert.equal(await status(reopened),200)
  assert.equal(await status(reopened,{Cookie:auth.Cookie+'0'}),401)
  const rotated=await serve(t,{...config,password:randomBytes(32).toString('hex')})
  assert.equal(await status(rotated),401)
  time+=1
  assert.equal(await status(reopened),401)
  const fresh=await signedIn(reopened)
  const logout=origin=>reopened('/usage/logout',{method:'POST',redirect:'manual',headers:{...fresh,Origin:origin}})
  assert.equal((await logout('https://example.org')).status,403)
  assert.equal(await status(reopened,fresh),200)
  const loggedOut=await logout(site)
  assert.equal(loggedOut.status,303)
  assert.match(loggedOut.headers.get('set-cookie'),/Max-Age=0/)
  assert.equal(await status(reopened,fresh),401)
})

test('only a strong configured secret enables login, with bounded attempts and same-origin forms',async t=>{
  assert.throws(()=>usageRoutes({file:':memory:',password:'short'}),/32-byte/)
  const request=await serve(t,{file:':memory:',password})
  assert.equal((await signIn(request,password,'https://example.org')).status,403)
  assert.equal((await signIn(request,'x'.repeat(513))).status,413)
  for(let i=0;i<7;i++){
    const denied=await signIn(request,'invalid')
    assert.equal(denied.status,401)
    assert.equal(denied.headers.get('set-cookie'),null)
  }
  assert.equal((await signIn(request)).status,429)
})

test('reports require a password and supply aggregate data only',async t=>{
  const request=await serve(t,{file:':memory:',password,now:()=>start})
  const id=randomUUID()
  const send=(data,headers={})=>request('/activity',{method:'POST',
    headers:{Origin:site,'Content-Type':'application/json',...headers},body:JSON.stringify(data)})
  const event={id,event:'active'}
  assert.equal((await request('/activity',{method:'HEAD'})).status,204)
  assert.equal((await send(event,{Origin:'http://localhost'})).status,403)
  assert.equal((await send(event,{'Content-Type':'text/plain'})).status,415)
  assert.equal((await send({...event,project:'secret'})).status,400)
  assert.equal((await send({...event,event:'other'})).status,400)
  assert.equal((await send({...event,id:'name'})).status,400)
  assert.equal((await send('x'.repeat(130))).status,413)
  assert.equal((await send(event,{DNT:'1'})).status,204)
  assert.equal((await send(event,{'Sec-GPC':'1'})).status,204)
  const auth=await signedIn(request)
  const read=()=>request('/usage/report.json',{headers:auth}).then(r=>r.json())
  assert.equal((await read()).all.visitors,0)
  await Promise.all(Array.from({length:6},async()=>assert.equal((await send(event)).status,204)))
  assert.equal((await read()).all.active,1)
  for(const path of ['/usage/','/usage/report.json','/usage/daily.csv']){
    const guest=await request(path)
    if(path==='/usage/'){
      const html=await guest.text()
      assert.match(html,/Dashboard password/)
      assert.doesNotMatch(html,/Active today/)
    }else assert.equal(guest.status,401)
    const response=await request(path,{headers:auth})
    assert.equal(response.status,200)
    assert.match(response.headers.get('cache-control'),/no-store/)
    const text=await response.text()
    assert(!text.includes(password)&&!text.includes(id))
    if(path.endsWith('csv'))assert.match(text,/2026-12-15,1,1,0,1,1,1,0/)
    if(path.endsWith('/'))assert.match(text,/Active today/)
  }
})

test('analytics disabled by default and separate from other routes',async t=>{
  const request=await serve(t)
  assert.equal((await request('/activity',{method:'HEAD'})).status,404)
  assert.equal((await request('/usage/')).status,404)
  assert.equal((await request('/coffee/config')).status,200)
})
