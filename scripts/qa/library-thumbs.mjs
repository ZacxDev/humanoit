import {chromium} from 'playwright-core'
import {mkdir,writeFile} from 'node:fs/promises'
const browser=await chromium.launch({channel:'chrome',headless:true})
try{
  const page=await browser.newPage({viewport:{width:328,height:350},deviceScaleFactor:2})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
  await mkdir('output/library',{recursive:true})
  await page.goto('http://127.0.0.1:5848/lab.html')
  await page.waitForFunction(()=>!!window.review)
  const keys=await page.evaluate(async onlyNamed=>{
    const {b,v}=window.review
    await Promise.all([b.enableReference(),b.enableHead()])
    await b.head.enableCreator()
    const {loadEpicPresets}=await import('/src/presets/epic.js')
    const {nativeProject}=await import('/src/app/storage.js')
    const {project,calculate,faceSettings}=await import('/src/app/models.js')
    const {stateFor}=await import('/src/app/runtime.js')
    const {prepareEyeSurfaces}=await import('/src/portrait/eye-accessories.js')
    const {prepareMakeup}=await import('/src/portrait/makeup-material.js')
    const {prepareLookEyes}=await import('/src/portrait/eye-atlas.js')
    const library=await loadEpicPresets(b)
    window.renderOne=async k=>{
      const isFace=k.startsWith('head-'),isBody=k.startsWith('body-')
      const id=k.replace(/^(head-|body-)/,'')
      const ue=id.startsWith('ue:')
      const file=ue?await library.load(id):null
      const s=ue?nativeProject(file):isFace?stateFor('asian','epic'):project(id)
      if(isFace&&!ue)s.head=faceSettings(id,s.head)
      if(!isFace)s.look.light='daylight'
      if(ue)s.look.clothing=true
      const m=calculate(file?{...b,evaluate:file.evaluate}:b,s,{coupledFace:file?.kind==='preset'})
      await Promise.all([prepareEyeSurfaces(s.look),prepareLookEyes(s.look),prepareMakeup(s.look.creatorMakeup)])
      v.update(m,s.look,true)
      const palette=[['#d1c9e2','#f3f0f8'],['#d5bfaf','#f5f1e8'],['#bbc8d7','#eff2f8'],['#c0cfca','#edf2f1'],['#d7cad1','#faf2f6']]
      const i=[...id].reduce((s,c)=>s+c.codePointAt(0),0),colors=palette[i%palette.length]
      if(!isFace)document.querySelector('#view').style.background='linear-gradient(152deg,'+colors[0]+','+colors[1]+')'
      const h=v.figure.geometry.boundingBox.max.y,face=isFace||file?.kind==='preset'
      const size=face?.323:isBody?.59:.692
      const d=(face?size:h*size)/(2*Math.tan(v.camera.fov*Math.PI/360)),a=face?.215:(i%3?-.31:.22)
      v.orbit.target.set(0,face?h-.134:h*(isBody?.742:.71),face?.043:0)
      v.camera.position.set(d*Math.sin(a),v.orbit.target.y+.08*d,v.orbit.target.z+Math.cos(a)*d)
      v.orbit.update();v.render()
    }
    if(onlyNamed)return library.entries.filter(x=>x.kind==='preset').map(x=>x.id)
    return [...library.entries.map(x=>x.id),...Object.keys(b.head.presets).map(k=>'head-'+k),...Object.keys(b.presets).map(k=>'body-'+k)]
  },process.env.ONLY_NAMED==='1')
  const files=[]
  for(const id of keys){
    const name=(id.replace('ue:','ue-').replace('body-','epic-'))+'.jpg'
    if(process.argv[2]&&!id.includes(process.argv[2]))continue
    await page.evaluate(id=>window.renderOne(id),id)
    if(errors.length)throw Error(errors.join('\n'))
    await page.screenshot({type:'jpeg',quality:94,path:'output/library/'+name})
    files.push(name)
  }
  console.log(files.length+' thumbnails rendered')
  await writeFile('output/library/render-index.json',JSON.stringify(files))
}finally{await browser.close()}
