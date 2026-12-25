export function editorTask(ctx){
  return async function task(label,fn){
    if(ctx.loading)return
    ctx.loading=true
    ctx.dom.mouthPicker?.cancelPreparation?.()
    const {busy,root}=ctx.dom
    const wasInert=root.inert
    busy.textContent=label;busy.hidden=false;root.inert=true
    try{return await fn()}catch(e){ctx.error(e)}
    finally{root.inert=wasInert;ctx.loading=false;busy.hidden=true}
  }
}
