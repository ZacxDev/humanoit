import {chromium} from 'playwright-core'
import {createHash,randomUUID} from 'node:crypto'
import {readFile,readdir,rename,writeFile} from 'node:fs/promises'
import {join,parse} from 'node:path'
import {GPU_ARGS} from './renderer.mjs'

process.umask(0o077)
const [dir,out]=process.argv.slice(2)
if(!dir||!out)throw Error('light-screen.mjs JPG_DIRECTORY OUTPUT.jsonl')
const names=(await readdir(dir,{withFileTypes:true})).filter(f=>f.isFile()&&/\.jpe?g$/i.test(f.name))
  .map(f=>f.name).sort((a,b)=>a.localeCompare(b,'en',{numeric:true}))
if(!names.length||new Set(names.map(n=>parse(n).name)).size!==names.length)throw Error('Expected JPG files with distinct stems')
const previous=await readFile(out,'utf8').catch(e=>{if(e.code!=='ENOENT')throw e;return ''})
const rows=previous.trim()?previous.trim().split('\n').map(line=>JSON.parse(line)):[]
if(rows.length>names.length)throw Error('Intake directory shrank')
const browser=await chromium.launch({executablePath:process.env.CHROME,args:GPU_ARGS})
try{
  const p=await browser.newPage({serviceWorkers:'block'})
  const url='http://127.0.0.1:5899'
  await p.route('**/*',r=>new URL(r.request().url()).origin===url?r.continue():r.abort())
  await p.route(url+'/source-only',r=>r.fulfill({contentType:'text/html',body:'<!doctype html>'}))
  await p.goto(url+'/source-only')
  for(const [index,file] of names.entries()){
    const bytes=await readFile(join(dir,file)),id=parse(file).name
    const sha256=createHash('sha256').update(bytes).digest('hex')
    if(index<rows.length){
      const old=rows[index]
      if(old.id!==id||old.sha256!==sha256||typeof old.qualified!=='boolean')throw Error('Changed intake at '+file)
      continue
    }
    const data=await p.evaluate(async bytes=>{
      const {defaults}=await import('/src/app/match-image/index.js')
      const {screen}=await import('/scripts/qa/match-eval/light-source.js')
      const photo=await defaults.decode(new File([new Uint8Array(bytes)],'source.jpg',{type:'image/jpeg'}))
      try{
        const found=await defaults.detect(photo.image)
        if(found.segmentError||found.hair?.error)throw Error('Segmentation failed')
        return screen(found)
      }finally{photo.release()}
    },[...bytes])
    rows.push({id,file,sha256,...data})
    const temp=out+'.'+randomUUID()+'.tmp'
    await writeFile(temp,rows.map(r=>JSON.stringify(r)).join('\n')+'\n',{flag:'wx'})
    await rename(temp,out)
    console.error(id,data.reason)
  }
}finally{await browser.close()}
