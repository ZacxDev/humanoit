import {chromium} from 'playwright-core'
import {mkdirSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {skinControls,views} from '../../src/skin/parameters.js'
const url=process.env.URL||'http://127.0.0.1:5848/'
const out='output/skin/'
mkdirSync(out,{recursive:true})
const browser=await chromium.launch({channel:'chrome'})
try{
 const page=await browser.newPage({viewport:{width:640,height:724}})
 const errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 page.on('console',e=>{if(e.type()==='error'||e.text().includes('GL_INVALID'))errors.push(e.text())})
 await page.goto(url+'lab.html')
 await page.waitForFunction(()=>window.review)
 await page.evaluate(async()=>{
   const {v,show}=window.review
   const {applyFinish,views}=await import('/src/skin/parameters.js')
   const {cameraTools}=await import('/src/studio/view.js')
   show('asian')
   const view=cameraTools(v,document.querySelector('#view'))
   window.setSkin=(finish,skin,channel='Shaded',extra={})=>{
     const look={...v.look,skin}
     applyFinish(look,finish)
     v.figure.surface.update({...look,...extra})
     v.figure.surface.uniforms.skinLight.value.z=views.indexOf(channel)
     v.render()
   }
   view.focus('head','front',false)
   v.camera.position.set(.19,v.orbit.target.y+.03,.89)
   v.orbit.update()
 })
 const sheets=[
   [['Soft matte','#f0c6ad'],['Freckled','#e0ae90'],['Dewy','#bd805e'],['Weathered','#ac755d'],['Oily','#714335'],['Natural','#402824']],
   views.slice(1,9).map(v=>['Natural','#e4b7a6',v]),
   [-100,0,40,100].map(m=>['Natural','#e4b7a6','Shaded',{skinMelanin:m}])
 ]
 for(const [i,sheet] of sheets.entries()){
   const renders=[]
   for(const item of sheet){
     await page.evaluate(v=>window.setSkin(...v),item)
     const png=await page.screenshot()
     renders.push(['data:image/png;base64,'+png.toString('base64'),i===2?'Melanin '+item[3].skinMelanin:item[2]||item[0]])
   }
   const gallery=await browser.newPage({viewport:{width:i?1280:1140,height:i===0?954:i===1?818:409}})
   await gallery.setContent(`<style>body{margin:0;display:grid;background:#171b24;color:white;grid-template-columns:repeat(${i?4:3},1fr);font:500 17px system-ui} img{width:100%;display:block}div{padding:12px 16px}</style>`+renders.map(([src,label])=>`<section><img src="${src}"><div>${label}</div></section>`).join(''))
   await gallery.screenshot({path:out+['finishes','channels','melanin'][i]+'.png'})
   await gallery.close()
 }
 const diffs=await page.evaluate(async controls=>{
   const {v}=window.review,gl=v.renderer.getContext()
   const sample=(look)=>{
     v.figure.surface.update(look);v.render()
     const bytes=new Uint8Array(640*724*4)
     gl.readPixels(0,0,640,724,gl.RGBA,gl.UNSIGNED_BYTE,bytes)
     return bytes
   }
   const changes={}
   const {cameraTools}=await import('/src/studio/view.js')
   const view=cameraTools(v,document.querySelector('#view'))
   for(const c of controls){
      if(c.id==='skinJoint'||c.id==='skinBodySpots')view.focus('full','front',false)
      else if(['skinEye','skinEyeRed','skinSpots'].includes(c.id))view.focus('head','front',false)
      const common={...v.look,skinFreckles:80,skinOil:55,skinSweat:24}
      const a=sample({...common,[c.id]:c.min}),b=sample({...common,[c.id]:c.max})
      let count=0
      for(let i=0;i<a.length;i++)count+=Number(a[i]!==b[i])
      changes[c.id]=count
   }
   return changes
 },skinControls)
 console.log(diffs)
 writeFileSync(out+'pixel-checks.json',JSON.stringify(diffs,null,2))
 assert.deepEqual(errors,[])
 assert.ok(Object.values(diffs).every(x=>x>0))
 await page.goto(url+'lab.html?engine=momentum')
 await page.waitForFunction(()=>window.review)
 await page.evaluate(()=>window.review.show('asian',{},{shade:'studio',skinOil:72}))
 assert.deepEqual(errors,[])
}finally{await browser.close()}
