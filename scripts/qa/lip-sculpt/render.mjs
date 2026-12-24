// Local Playwright study only. Vite serves unmodified product sources.
import {chromium} from 'playwright-core'
import {writeFileSync} from 'node:fs'
import {dir,readRecords} from './base.mjs'
const browser=await chromium.launch({executablePath:process.env.CHROMIUM,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']})
try{
  const page=await browser.newPage()
  await page.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort())
  await page.route('**/src/head/index.js*',async r=>{
    const res=await r.fetch(),source=await res.text(),mark='if(settings.lipCatch&&!inspectTeeth)'
    console.log('study route',r.request().url())
    if(!source.includes(mark))throw Error('Study insertion point changed')
    await r.fulfill({response:res,body:source.replace(mark,'if(settings.rawExpression?.studyId)globalThis.applyStudy(p); '+mark)})
  })
  await page.route('**/src/app/auto-align/fit-iris.js*',async r=>{
    const res=await r.fetch()
    await r.fulfill({response:res,body:(await res.text()).replaceAll('return detect(canvas,true)','return null')})
  })
  await page.goto('http://127.0.0.1:5904/editor.html')
  await page.waitForFunction(()=>window.humanoit&&!window.humanoit.loading&&document.querySelector('.viewport'),null,{timeout:120000})
  for(const id of process.argv.slice(2)){
    const records=id==='picker'?[]:readRecords(id)
    await page.evaluate(async({records,id})=>{
      window.applyStudy=p=>{
        for(const [i,x,y,z,dx,dy,dz] of records){
          if(Math.hypot(x-p[i],y-p[i+1],z-p[i+2])>1e-6)throw Error('Different base')
          p[i]+=dx;p[i+1]+=dy;p[i+2]+=dz
        }
        window.applied=true
      }
      window.applied=false
      const ctx=window.humanoit
      const {frontProbe}=await import('/src/app/auto-align/fit-iris.js')
      const {faceSettings}=await import('/src/head/catalog.js')
      const {Vector3}=await import('/node_modules/three/build/three.module.js')
      const s=ctx.snapshot()
      s.head=faceSettings('neutral')
      s.head.values.mouthWidth=2
      s.head.expression={smile:.55}
      s.head.rawExpression={mouthCornerUpL:.25,mouthCornerUpR:.25,mouthUpperLipRaiseL:.65,mouthLowerLipBiteL:1,mouthLowerLipRollInL:.75}
      s.head.rawExpression.studyId=id
      const probe=frontProbe(ctx,s,null,true,true)
      const view=probe.view,pos=view.position.clone(),rot=view.quaternion.clone()
      const center=probe.posed(s,m=>new Vector3().fromArray(m.positions,2905*3).applyMatrix4(ctx.stage.figure.mesh.matrixWorld))
      window.drawStudy=async degrees=>{
        view.zoom=degrees==='detail'?2.5:1
        view.updateProjectionMatrix()
        if(degrees==='detail')degrees=0
        const axis=new Vector3(0,1,0),angle=degrees*Math.PI/180
        view.position.copy(pos).sub(center).applyAxisAngle(axis,angle).add(center)
        if(view.zoom>1)view.position.y=center.y
        view.quaternion.copy(rot)
        view.rotateOnWorldAxis(axis,angle)
        view.updateMatrixWorld()
        await probe.readState(s)
        if(records.length&&!window.applied)throw Error('Missing study hook')
        const pt=center.clone().project(view)
        const c=document.createElement('canvas')
        c.width=280;c.height=140
        c.getContext('2d').drawImage(probe.canvas,-180,65-Math.round(384-pt.y*384))
        return c.toDataURL().split(',')[1]
      }
      window.endStudy=()=>probe.dispose()
    },{records,id})
    for(const angle of process.env.DETAIL?['detail']:[0,39,-39,'detail']){
      const png=await page.evaluate(a=>window.drawStudy(a),angle)
      writeFileSync(dir+id+'-'+angle+'.png',Buffer.from(png,'base64'))
      console.log(id,angle)
    }
    await page.evaluate(()=>window.endStudy())
  }
}finally{await browser.close()}
