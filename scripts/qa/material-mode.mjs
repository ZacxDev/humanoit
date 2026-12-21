// The viewport mode and the renderer used by Full are independent choices.
export function viewportControls(page){
  const modes=page.getByRole('group',{name:'Viewport mode',exact:true})
  const picker=modes.getByRole('combobox',{name:'Preview mode',exact:true})
  const inspector=page.locator('.inspector')
  const fill=inspector.getByLabel('Fill render pipeline',{exact:true})
  async function selectMode(name){
    if(await picker.isVisible())await picker.selectOption({label:name})
    else await modes.getByRole('button',{name,exact:true}).click()
  }
  async function selectFill(name){
    if(!await fill.isVisible())await page.getByRole('button',{name:'Viewport settings',exact:true}).click()
    await fill.selectOption({label:name})
    if(await page.locator('.open-inspector').count())await inspector.getByRole('button',{name:'Clear selection',exact:true}).click()
  }
  return {modes,picker,inspector,fill,selectMode,selectFill}
}

// New profiles can open in plain sculpt mode. Exercise the real viewport
// selector before comparing iris, skin, lash or makeup pixels.
export async function studio(page){
  const {modes,selectMode}=viewportControls(page)
  if(await modes.locator('[data-id=studio]').getAttribute('aria-pressed')!=='true')await selectMode('Full')
  await page.waitForFunction(()=>(forma.viewportShade??forma.s.look.shade)==='studio'&&!forma.loading)
}
