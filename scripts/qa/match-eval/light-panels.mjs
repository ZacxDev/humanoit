// Build in a new local directory. Never copy sealed/ to a reviewer.
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {execFileSync} from 'node:child_process'
import {isDeepStrictEqual} from 'node:util'
import {targets,validate,hash} from './light-replay.mjs'
import {schedule,brief,scorePanels} from './light-blind.mjs'

process.umask(0o077)
const [action,root,...args]=process.argv.slice(2)
if(!root||!['build','score'].includes(action))throw Error('build NEW_DIRECTORY STILLS | score DIRECTORY R1 R2 R3')
const panels=join(root,'panels'),sealed=join(root,'sealed'),keyPath=join(sealed,'key.json')
const json=async path=>JSON.parse(await readFile(path,'utf8'))
if(action==='build'){
  if(args.length!==1)throw Error('Supply the stills directory')
  const source=resolve(args[0]),rows=[]
  for(const r of await targets('/tmp/hd-mouth-cx/light0-gpu.Ii28fKyZ')){
    const row=await json(join(source,r.key+'.json'))
    validate(r,row)
    const {studio,fit,exposure}=row.images
    const identical=fit===studio||fit===exposure||isDeepStrictEqual(r.selected.fit,r.selected.exposure)
    rows.push({key:r.key,group:r.group,identical})
  }
  await mkdir(root)
  await mkdir(panels)
  await mkdir(sealed)
  const cards=schedule(rows)
  for(const card of cards){
    const path=join(panels,card.id+'.png')
    const digest=execFileSync('python3',[ '-c',`
import sys,json,hashlib,io,base64
from PIL import Image,ImageDraw,ImageFont
with open(sys.argv[1]) as f: frames=json.load(f)['images']
canvas=Image.new('RGB',(1328,1672),(124,124,124))
draw=ImageDraw.Draw(canvas)
font=ImageFont.load_default(size=30)
pixels={}
for i,(label,arm) in enumerate(zip(['Source','A','B','C'],['source']+sys.argv[3:])):
 frame=Image.open(io.BytesIO(base64.b64decode(frames[arm].split(',')[1]))).convert('RGBA')
 if frame.size!=(640,768):raise ValueError('Frame size')
 x,y=16+656*(i%2),56+828*(i//2)
 draw.text((x+320,y-25),label,font=font,fill='white',anchor='mm')
 canvas.paste(frame,(x,y),frame)
 pixels[arm]=hashlib.sha256(canvas.crop((x,y,x+640,y+768)).tobytes()).hexdigest()
canvas.save(sys.argv[2])
print(json.dumps(pixels))
`,join(source,card.key+'.json'),path,...card.order],{encoding:'utf8'})
    const pixels=JSON.parse(digest)
    card.identical||=pixels.fit===pixels.studio||pixels.fit===pixels.exposure
    card.hash=hash(await readFile(path))
  }
  const key=JSON.stringify(cards,null,2)
  await writeFile(keyPath,key,{mode:0o400,flag:'wx'})
  await writeFile(join(sealed,'key.sha256'),hash(key)+'\n',{mode:0o400,flag:'wx'})
  await writeFile(join(root,'instructions.txt'),brief)
  console.log('Panels ready. Keep sealed/ separate. Key SHA-256',hash(key))
}else{
  if(args.length!==3)throw Error('Three frozen reader files required')
  const data=await readFile(keyPath)
  if(hash(data)!==(await readFile(join(sealed,'key.sha256'),'utf8')).trim())throw Error('Key changed')
  const cards=JSON.parse(data)
  for(const card of cards)if(hash(await readFile(join(panels,card.id+'.png')))!==card.hash)throw Error('Panel changed')
  try{console.log(JSON.stringify(scorePanels(cards,await Promise.all(args.map(json))),null,2))}
  catch(e){console.error('INCONCLUSIVE: invalid or missing votes',e.message);process.exitCode=1}
}
