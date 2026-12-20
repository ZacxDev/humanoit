// Call only while holding the workspace lock. An update may be waiting on
// the very tab opening the editor. sw.ready can still refer to the previous
// catalog, and both versions use the same script URL.
export async function controlPack(){
  let sw,registration
  try{sw=navigator.serviceWorker}catch{return null}
  if(!sw)return null
  const worker=new URL('/pack-worker.js',location.origin)
  if(sw.controller&&sw.controller.scriptURL!==worker.href)
    throw Error('Unexpected service worker. Use a dedicated editor origin.')
  try{
    registration=await sw.register(worker,{type:'module',updateViaCache:'none'})
  }catch(error){
    // An embedded browser can expose the API but deny registration.
    // Never continue with an old controller if its update failed.
    if(sw.controller)throw error
    return null
  }
  if(!registration){
    if(sw.controller)throw Error('Could not update the local file service. Reload to retry.')
    return null
  }
  // Registering the same URL may return the current registration before
  // its background update check starts. Wait for the check explicitly.
  if(!registration.installing&&!registration.waiting)await registration.update()
  const target=registration.installing??registration.waiting??registration.active
  if(target?.scriptURL!==worker.href)throw Error('Unexpected service worker. Use a dedicated editor origin.')
  await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>finish(Error('The browser could not start the local file service. Reload to retry.')),12000)
    function finish(error){
      clearTimeout(timer)
      target.removeEventListener('statechange',check)
      sw.removeEventListener('controllerchange',check)
      if(error)reject(error)
      else resolve()
    }
    function check(){
      if(target.state==='redundant')return finish(Error('The local file service changed. Reload to retry.'))
      if(target.state==='installed')target.postMessage('humanoit-activate-pack')
      if(target.state==='activated'&&sw.controller===target)finish()
    }
    target.addEventListener('statechange',check)
    sw.addEventListener('controllerchange',check)
    check()
  })
  return sw
}
