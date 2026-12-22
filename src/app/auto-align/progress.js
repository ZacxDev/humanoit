const pause=()=>new Promise(resolve=>setTimeout(resolve,0))

// Busy text, Escape to cancel, and abort when the project changes under
// a running fit (an undo or another edit). Shared by every fit caller.
// guard() runs before every report and may throw; onProgress(text) sees
// each report that reaches the busy text (the wizard's progress feed).
export function cancellable(ctx,original,{guard,onProgress}={}){
  let cancel=false,last=0
  function escape(e){
    if(e.key==='Escape'){e.stopImmediatePropagation();cancel=true}
  }
  return {
    start(){window.addEventListener('keydown',escape,true)},
    stop(){window.removeEventListener('keydown',escape,true)},
    get cancelled(){return cancel},
    async progress(text,force=false){
      guard?.()
      if(force||performance.now()-last>75){
        if(onProgress)await onProgress(text)
        ctx.dom.busy.textContent=text+' · Esc to cancel'
        await pause()
        last=performance.now()
      }
      if(cancel||ctx.s!==original)throw new DOMException('Cancelled','AbortError')
    }
  }
}
