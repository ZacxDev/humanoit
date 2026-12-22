import {resolveAsset} from '../../services/epic-paths.mjs'
import {dirname} from 'node:path'
import {chromium} from 'playwright-core'
import {mkdir} from 'node:fs/promises'
import {presetsFor,bodyPreset} from '../../src/app/studio-presets.js'
const browser=await chromium.launch({channel:'chrome',headless:true})
try{
const page=await browser.newPage({viewport:{width:360,height:378},deviceScaleFactor:1})
const errors=[]
page.on('pageerror',e=>errors.push(e.message))
page.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
const bg={asian:['#cdc6bf','#faf7f3']}
for(const engine of process.argv.slice(2).length?process.argv.slice(2):['epic','momentum']){
  if(!['epic','momentum'].includes(engine))throw Error('Unknown engine '+engine)
  await page.goto('http://127.0.0.1:5848/lab.html?engine='+engine)
  await page.waitForFunction(()=>!!window.review,null,{timeout:20000})
  for(const k of presetsFor(engine)){
    if(bodyPreset(k)?.thumb)continue
    if(process.env.FORMA_THUMB&&k!==process.env.FORMA_THUMB)continue
    const file=resolveAsset('public/thumbs/'+engine+'-'+k+'.jpg')
    await mkdir(dirname(file),{recursive:true})
    await page.evaluate(({k,colors})=>{
      const {v,show}=window.review
      const body=show(k,{pose:'relaxed'},{light:'daylight'})
      document.querySelector('#view').style.background='linear-gradient(155deg,'+colors[0]+','+colors[1]+')'
      const h=v.figure.geometry.boundingBox.max.y
      const d=h*.604/(2*Math.tan(v.camera.fov*Math.PI/360))
      const a=.24
      v.orbit.target.set(0,h*.739,0)
      v.camera.position.set(d*Math.sin(a),h*.873,Math.cos(a)*d)
      v.orbit.update()
      v.render()
    },{k,colors:bg[k]})
    await page.screenshot({path:file,type:'jpeg',quality:94})
  }
  console.log(engine,presetsFor(engine).length,errors)
}
}finally{await browser.close()}
