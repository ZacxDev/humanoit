// Real-photo runtime crops (mouth-classifier.js mouthCrop, field 1.6, size 96) from the photo pipeline's face detection
// (detect face; on error with a pose, detectHead), as read8c.mjs and the match step do.
// usage: node real-run.mjs <outDir> <key=path,...file list json>
// Writes <out>/<key>.f32 (Float32 3x96x96 planar) and <out>/<key>.json (status, yaw, retry, crop flags, a 120/2.0 crop too).
import {chromium} from '/home/zach/workspace/humanoit-match-nose/node_modules/playwright-core/index.mjs'
import {readFile,writeFile,mkdir} from 'node:fs/promises'
import {existsSync} from 'node:fs'
import {chromiumArgs} from '/home/zach/workspace/humanoit-mouth-cls/scripts/qa/match-eval/renderer.mjs'
const [out,listFile]=process.argv.slice(2)
const list=JSON.parse(await readFile(listFile,'utf8'))
await mkdir(out,{recursive:true})
const url=(process.env.HUMANOIT_URL||'http://127.0.0.1:5899/').replace(/\/?$/,'/')
const browser=await chromium.launch({executablePath:process.env.CHROME,headless:true,args:chromiumArgs('gpu')})
try{
  const page=await (await browser.newContext({viewport:{width:1200,height:900}})).newPage()
  page.setDefaultTimeout(900000)
  page.on('pageerror',e=>console.error('[pageerror]',e.message))
  const byName=new Map(list.map(r=>['/__img/'+r.key+'.jpg',r.path]))
  await page.route('**/__img/**',r=>{const p=byName.get(new URL(r.request().url()).pathname);return p?r.fulfill({path:p,contentType:'image/jpeg'}):r.fulfill({status:404})})
  await page.goto(url+'editor.html')
  await page.waitForFunction(()=>window.humanoit&&!window.humanoit.loading&&document.querySelector('.viewport'),null,{timeout:900000})
  for(const r of list){
    if(existsSync(`${out}/${r.key}.json`))continue
    const res=await page.evaluate(async key=>{
      const {detect,detectHead}=await import('/src/app/auto-align/detect.js')
      const {mouthCrop}=await import('/src/app/match-image/mouth-classifier.js')
      const image=new Image();image.src='/__img/'+key+'.jpg';await image.decode()
      const pose=await detect(image,false)
      let face=await detect(image,true)
      if(face.error&&!pose.error)face=await detectHead(image,false,pose)
      if(face.error||!face.photo?.data)return {status:face.error??'no photo'}
      const a=mouthCrop(face.photo,face.points),b=mouthCrop(face.photo,face.points,{size:120,field:2})
      const P=face.points,span=Math.hypot(P[61].x-P[291].x,P[61].y-P[291].y)*face.photo.height
      const enc=f=>{const u=new Uint8Array(f.buffer);let s='';for(let i=0;i<u.length;i+=32768)s+=String.fromCharCode(...u.subarray(i,i+32768));return btoa(s)}
      return {status:'ok',crop:!!face.crop,retry:!!face.retry,spanPx:+span.toFixed(1),a:enc(a),b:enc(b)}
    },r.key)
    if(res.a){await writeFile(`${out}/${r.key}.f32`,Buffer.from(res.a,'base64'));await writeFile(`${out}/${r.key}.120.f32`,Buffer.from(res.b,'base64'))}
    delete res.a;delete res.b
    await writeFile(`${out}/${r.key}.json`,JSON.stringify(res))
    console.error(r.key,res.status,res.spanPx)
  }
}finally{await browser.close()}
