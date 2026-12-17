// Fetch the photo-match evaluation images (Wikimedia Commons thumbnails,
// public domain / CC0 / CC BY / CC BY-SA; see the manifest for attribution).
// Images stay outside the repository.
//   node scripts/qa/match-eval/download.mjs [DIR=/tmp/hd-eval/img]
import {readFile,writeFile,mkdir,access} from 'node:fs/promises'
import {join} from 'node:path'

const dir=process.argv[2]||'/tmp/hd-eval/img'
const {images}=JSON.parse(await readFile(new URL('../../../tests/app/fixtures/match-eval-manifest.json',import.meta.url),'utf8'))
await mkdir(dir,{recursive:true})
const headers={'User-Agent':'humanoit-match-eval/1 (https://github.com/ZacxDev/humanoit)'}
for(const url of new Set(images.map(i=>i.download))){
  const file=join(dir,images.find(i=>i.download===url).file)
  if(await access(file).then(()=>true,()=>false))continue
  const response=await fetch(url,{headers})
  if(!response.ok)throw Error(response.status+' '+url)
  await writeFile(file,new Uint8Array(await response.arrayBuffer()))
  console.log(file)
  await new Promise(r=>setTimeout(r,500))
}
