import {privateRoute,packResponse} from './pack.js'
import {contentFiles} from '../../../services/content-catalog.mjs'
import {handles,workspaceLock} from './handles.js'

function fromTab(client,present){
  return {present,async read(key){
    // Library items may be installed after the workspace opened.
    if(!present.includes(key)&&!contentFiles.has(key))throw Error('Missing package file.')
    const {port1,port2}=new MessageChannel()
    return new Promise((resolve,reject)=>{
      const timeout=setTimeout(()=>finish(),30000)
      function finish(bytes){
        clearTimeout(timeout)
        port1.close()
        if(bytes instanceof ArrayBuffer)resolve(new Blob([bytes]))
        else reject(Error('Companion unavailable.'))
      }
      port1.onmessage=event=>finish(event.data)
      client.postMessage({type:'humanoit-pack-file',key},[port2])
    })
  }}
}

// No cache and no forwarding to the host, even on revoked access. Project
// files are never addressable as URLs. Workers use the same pack as the UI.
// A Web Locks client ID need not be the service worker's WindowClient ID.
self.addEventListener('message',event=>{
  if(event.source?.type!=='window')return
  if(event.data==='humanoit-pack-client')event.ports[0]?.postMessage(event.source.id)
  if(event.data==='humanoit-activate-pack')event.waitUntil(self.skipWaiting())
})
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()))
// Keep nested workers usable on isolated hosts serving static solver assets.
async function hairResponse(request){
  const response=await fetch(request)
  if(!response.ok||response.type!=='basic')return response
  const headers=new Headers(response.headers)
  headers.set('Cross-Origin-Embedder-Policy','require-corp')
  return new Response(response.body,{status:response.status,headers})
}
self.addEventListener('fetch',event=>{
  const {request,clientId}=event
  const url=new URL(request.url)
  const path=url.pathname.slice(1)
  if(url.origin!==location.origin)return
  if(path.startsWith('hair-solver/')&&request.destination==='worker'){
    event.respondWith(hairResponse(request))
    return
  }
  if(!privateRoute(path))return
  event.respondWith((async()=>{
    if(!clientId||request.method!=='GET'||request.mode==='navigate')return new Response(null,{status:403})
    const {held}=await navigator.locks.query()
    const owner=held.find(lock=>lock.name===workspaceLock)
    if(!owner)return new Response(null,{status:403})
    const pack=await handles(store=>store.get('pack'))
    if(!pack?.native)throw Error('Connect Companion first.')
    return packResponse(fromTab(await self.clients.get(pack.client),pack.present),path)
  })().catch(()=>new Response('Private character data unavailable',{status:404})))
})
