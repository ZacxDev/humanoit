import {chromium} from 'playwright-core'
import {createHash,randomBytes} from 'node:crypto'
import {readFile,mkdir,writeFile,rename,stat} from 'node:fs/promises'
import {join} from 'node:path'
import {SOFTWARE_ARGS} from './renderer.mjs'
import {unique,majority,agreement} from './gloss.js'

process.umask(0o077)
const [root,...files]=process.argv.slice(2)
if(!root||![0,3].includes(files.length))throw Error('gloss-source.mjs ROOT [R1.json R2.json R3.json]')
const cache=join(root,'rows')
const votes=await Promise.all(files.map(async path=>{
  if((await stat(path)).mode&0o222)throw Error('Freeze reader votes first')
  return JSON.parse(await readFile(path,'utf8'))
}))
const review=files.length>0
const scores=new Map()
await mkdir(cache,{recursive:true})
const {images}=JSON.parse(await readFile('tests/app/fixtures/match-eval-manifest.json'))
const base='http://127.0.0.1:5899'
const rows=[]
async function open(browser){
  for(let i=1;;i++){
    const p=await browser.newPage({serviceWorkers:'block'})
    try{
      await p.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort())
      await p.route(base+'/blank',r=>r.fulfill({contentType:'text/html',body:'<!doctype html>'}))
      await p.goto(base+'/blank',{timeout:60000})
      return p
    }catch(e){
      await p.close()
      if(i===3||e.name!=='TimeoutError')throw e
    }
  }
}
const roster=review?JSON.parse(await readFile(join(root,'key.json'),'utf8')):[]
if(review){
  for(const vote of votes)if(Object.keys(vote).length!==roster.length)throw Error('Incomplete reader file')
  for(const {key,token} of roster)scores.set(key,{label:majority(votes.map(v=>v[token]))})
}
const browser=await chromium.launch({executablePath:process.env.CHROME,args:SOFTWARE_ARGS})
try{
  const p=await open(browser)
  for(const {key,file,crop,labels,private:restricted} of images){
    if(restricted)throw Error('Public manifest only')
    if(!/^[-\w.]+\.jpg$/i.test(file)||!/^[-\w]+$/.test(key))throw Error('Invalid public row')
    const path=join(cache,key+'.json')
    const bytes=await readFile(join('/tmp/hd-eval/img',file))
    const hash=createHash('sha256').update(bytes).update(JSON.stringify([crop,labels])).digest('hex')
    const prior=await readFile(path,'utf8').catch(e=>{if(e.code!=='ENOENT')throw e})
    if(prior){
      const row=JSON.parse(prior)
      if(row.hash!==hash||row.key!==key)throw Error('Changed input '+key)
      rows.push(row)
      if(!review||!scores.has(key))continue
      if(!roster.some(r=>r.key===key&&r.token===row.token&&r.hash===hash))throw Error('Stale key '+key)
    }
    if(review&&!prior)throw Error('Incomplete source census')
    const result=await p.evaluate(async({bytes,crop,labels,review})=>{
      const {detect}=await import('/src/app/auto-align/detect.js')
      const {classify}=await import('/src/app/match-image/classify.js')
      const {support}=await import('/scripts/qa/match-eval/gloss.js')
      let blob=new Blob([new Uint8Array(bytes)],{type:'image/jpeg'})
      const make=(width,height)=>Object.assign(document.createElement('canvas'),{width,height})
      if(crop){
        const bmp=await createImageBitmap(blob),[x,y,w,h]=crop
        const c=make(Math.round(w*bmp.width),Math.round(h*bmp.height))
        c.getContext('2d').drawImage(bmp,-x*bmp.width,-y*bmp.height)
        bmp.close()
        blob=await new Promise(r=>c.toBlob(r,'image/png'))
      }
      const img=new Image()
      img.src=URL.createObjectURL(blob)
      await img.decode()
      URL.revokeObjectURL(img.src)
      const face=await detect(img,true)
      const q=support(face,classify({face}).face?.band==='front',labels)
      if(q.skip)return q
      const {width:w,height:h}=face.photo
      const photo=make(w,h)
      photo.getContext('2d').drawImage(img,0,0,w,h)
      if(review){
        const {traceLipPixels}=await import('/src/lips/detect.js')
        const {unwrapLips,estimateSurface}=await import('/src/lips/surface.js')
        const data=photo.getContext('2d').getImageData(0,0,w,h)
        try{
          const trace=traceLipPixels(data,face.points)
          if(trace.source!=='Face landmarks')return {error:'No anchored trace'}
          return {proxy:estimateSurface(unwrapLips(data,trace)).lipGloss}
        }catch(e){return {error:e.message}}
      }
      const a=face.points[61],b=face.points[291],cx=(w+h*(a.x+b.x))/2,cy=h*(1-a.y-b.y)/2
      const card=make(700,430),g=card.getContext('2d')
      g.fillStyle='#333';g.fillRect(0,0,700,430)
      const draw=(size,x,y)=>{
        const k=Math.min(size/w,(180)/h)
        g.drawImage(photo,x+(size-w*k)/2,y+(180-h*k)/2,w*k,h*k)
      }
      draw(270,0,0)
      const mw=Math.round(1.45*q.width),mh=Math.round(.86*q.width)
      const cut=make(mw,mh)
      cut.getContext('2d').drawImage(photo,Math.round(mw/2-cx),Math.round(mh/2-cy))
      g.drawImage(cut,Math.round(480-mw/2),Math.round(90-mh/2))
      g.drawImage(cut,150,184,400,238)
      return {...q,png:card.toDataURL()}
    },{bytes:[...bytes],crop,labels,review})
    if(review){
      Object.assign(scores.get(key),result)
      continue
    }
    const row={...result,key,file,hash,token:randomBytes(9).toString('hex')}
    await writeFile(path+'.tmp',JSON.stringify(row))
    await rename(path+'.tmp',path)
    rows.push(row)
    console.log(key,result.skip??'supported')
  }
}finally{await browser.close()}
const selected=unique(rows)
if(review){
  if(selected.length!==scores.size||selected.some(r=>!scores.has(r.key)))throw Error('Changed roster')
  const summary=agreement([...scores.values()])
  await writeFile(join(root,'agreement.json'),JSON.stringify({summary,rows:Object.fromEntries(scores)},null,2),{flag:'wx'})
  console.log(summary)
  process.exit(0)
}
await mkdir(join(root,'source'),{recursive:true})
for(const row of selected)await writeFile(join(root,'source',row.token+'.png'),Buffer.from(row.png.split(',')[1],'base64'))
await writeFile(join(root,'key.json'),JSON.stringify(selected.map(({png,...r})=>r),null,2))
console.log('unique',selected.length)
