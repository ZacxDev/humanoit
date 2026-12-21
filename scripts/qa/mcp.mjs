import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {Client} from '@modelcontextprotocol/sdk/client/index.js'
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js'

// Exercise the same command an MCP host runs. Keep the one-time instruction
// inside the test profile, off the system clipboard and out of logs.
export async function exerciseAssistant(page,out,command,script){
  const origin=new URL(page.url()).origin
  const client=new Client({name:'humanoit-qa',version:'1.0.0'})
  const home=await mkdtemp(join(tmpdir(),'humanoit-mcp-test-'))
  const transport=new StdioClientTransport({command,args:[script,origin],
    env:{HOME:home,USERPROFILE:home,LOCALAPPDATA:home,XDG_CONFIG_HOME:home}})
  const call=(name,args={})=>client.callTool({name,arguments:args})
  const run=async(name,args)=>{
    const result=await call(name,args)
    assert(!result.isError,result.content[0].text)
    return result.structuredContent
  }
  const click=name=>page.getByRole('button',{name,exact:true}).click()
  await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async s=>window.pairLine=s}}))
  async function copySkill(){
    await click('Copy skill link')
    assert(await page.evaluate(()=>window.pairLine==='https://github.com/azakhary/humanoit/blob/dev/mcp/SKILL.md'))
    await page.evaluate(()=>{window.pairLine=''})
  }
  async function pair(control){
    await click('Settings')
    await click('AI assistant (MCP)')
    if(!control){
      await page.evaluate(()=>{navigator.clipboard.writeText=async()=>{throw Error('Clipboard blocked')}})
      await click('Copy skill link')
      const link=page.getByRole('textbox',{name:'GitHub skill link'})
      assert(await link.evaluate(el=>el.readOnly&&el.selectionStart===0&&el.selectionEnd===el.value.length))
      await page.evaluate(()=>{navigator.clipboard.writeText=async s=>window.pairLine=s})
    }
    await copySkill()
    if(control)await page.getByText('Allow editor control',{exact:true}).click()
    await click('Enable MCP')
    if(control)await page.locator('dialog.settings-window').screenshot({path:out+'mcp.png'})
    await click('Copy instructions')
    await page.waitForFunction(()=>window.pairLine?.includes('with code '))
    assert(await page.evaluate(({origin,command,script})=>{
      const server=JSON.parse(window.pairLine.match(/with this exact configuration (\{.*?\})/)[1])
      return window.pairLine.includes('humanoit://guide')&&server.command===command&&server.args[0]===script&&
        server.args[1]===origin&&/^--profile=[a-f0-9-]{36}$/.test(server.args[2])
    },{origin,command,script}))
    const pairing=await page.evaluate(()=>{
      const [,code,port]=window.pairLine.match(/with code ([a-f0-9-]+) and port (\d+)/)
      return {code,port:Number(port)}
    })
    assert.equal((await run('humanoit_pair',pairing)).connected,true)
    await page.getByText('Connected · '+(control?'Editor control':'Inspect only'),{exact:true}).waitFor()
    await page.getByText('Local connection · Port '+pairing.port,{exact:true}).waitFor()
    await copySkill()
    assert.equal((await run('humanoit_inspect')).busy,true)
    if(!control){
      const permission=page.getByRole('checkbox',{name:'Allow editor control'})
      const toggle=()=>page.getByText('Allow editor control',{exact:true}).click()
      page.once('dialog',dialog=>dialog.dismiss())
      await toggle()
      assert(!await permission.isChecked())
      assert.equal((await run('humanoit_inspect')).access,'inspect')
      page.once('dialog',dialog=>dialog.accept())
      await toggle()
      assert(await permission.isChecked())
      assert.equal((await run('humanoit_inspect')).access,'control')
      assert.match((await call('humanoit_open_panel',{panel:'Hair'})).content[0].text,/Close Settings/)
      await click('Cancel')
      assert.equal((await run('humanoit_open_panel',{panel:'Hair'})).panel,'Hair')
      await click('Settings')
      await click('AI assistant (MCP)')
      await toggle()
      assert(!await permission.isChecked())
      assert.equal((await run('humanoit_inspect')).access,'inspect')
    }
    assert((await call('humanoit_open_panel',{panel:'Hair'})).isError)
    await click('Cancel')
    await page.locator('dialog.settings-window').waitFor({state:'hidden'})
    const info=await run('humanoit_inspect')
    assert.equal(info.access,control?'control':'inspect')
    return info
  }
  try{
    await client.connect(transport)
    assert((await client.listTools()).tools.some(t=>t.name==='humanoit_pair'))
    assert.match((await client.readResource({uri:'humanoit://guide'})).contents[0].text,/humanoit_inspect/)
    assert((await call('humanoit_inspect')).isError)
    await pair(false)
    assert((await call('humanoit_open_panel',{panel:'Hair'})).isError)
    await click('AI assistant settings')
    assert.equal((await run('humanoit_inspect')).busy,true)
    await click('Disable MCP')
    await click('Cancel')
    const original=await pair(true)
    assert((await call('humanoit_open_panel',{panel:'Settings'})).isError)
    assert.equal((await run('humanoit_open_panel',{panel:'Hair'})).panel,'Hair')
    assert.equal((await run('humanoit_open_panel',{panel:'Clothing'})).panel,'Clothing')
    const garment=original.garments[0].id,color='#5577aa'
    assert((await call('humanoit_set_garment_color',{garment,color,extra:1})).isError)
    const edited=await run('humanoit_set_garment_color',{garment,color})
    assert.equal(edited.garments[0].color,color)
    await page.locator('.garment-swatch').first().waitFor()
    assert.equal(await page.locator('.garment-swatch').first().evaluate(e=>e.style.backgroundColor),'rgb(85, 119, 170)')
    await page.locator('button[aria-label^="Undo ("]').first().click()
    await page.waitForFunction(()=>!document.querySelector('.busy:not([hidden])'))
    assert.deepEqual((await run('humanoit_inspect')).garments,original.garments)
    await click('Open project')
    await click('New Project')
    await page.waitForFunction(()=>!document.querySelector('.busy:not([hidden])'))
    assert((await call('humanoit_open_panel',{panel:'Hair'})).isError)
    await page.locator('.pg-project-tab-name').filter({hasText:'Web check'}).click()
    await page.waitForFunction(()=>!document.querySelector('.busy:not([hidden])'))
    console.log('MCP discovery, guide, pairing, access limits, modal guard, panels, garment edit, Undo, disconnect and project isolation passed.')
  }finally{
    await client.close()
    await rm(home,{recursive:true,force:true})
  }
}
