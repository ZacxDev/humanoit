// Exercise the actual material module graph without private packs or an app
// server. Opposing synthetic slope rows exercise the left/right atlas lookup.
import {build} from 'esbuild'

export async function fabricPage(page){
  const {outputFiles}=await build({
    stdin:{contents:"export * from './src/clothing/shader.js';export * as T from 'three'",resolveDir:process.cwd()},
    format:'esm',bundle:true,write:false,
    plugins:[{name:'fabric-fixtures',setup(b){
      b.onLoad({filter:/epic\/tables\.js$/},()=>({contents:'export default {}'}))
      b.onLoad({filter:/clothing\/stocking-pack\.js$/},()=>({contents:'export const stockingDetail=true'}))
    }}]
  })
  await page.route('**/*',async route=>{
    const path=new URL(route.request().url()).pathname
    if(path==='/')return route.fulfill({contentType:'text/html',body:'<link rel="icon" href="data:,">'})
    if(path==='/shader.js')return route.fulfill({contentType:'text/javascript',body:outputFiles[0].text})
    if(path==='/stockings/stocking-folds.png'||path==='/stockings/stocking-weave.png'){
      const png=await page.evaluate(folds=>{
        const tile=document.createElement('canvas')
        tile.width=1024
        tile.height=256
        const g=tile.getContext('2d')
        for(let row=0;row<8;row++){
          g.fillStyle=folds?(row%2?'#ad80ff':'#5380ff'):'#8080ff'
          g.fillRect(0,row*32,1024,32)
        }
        return tile.toDataURL().split(',')[1]
      },path.includes('folds'))
      return route.fulfill({contentType:'image/png',body:Buffer.from(png,'base64')})
    }
    return route.abort()
  })
  await page.goto('http://fabric.test/')
}
