// Overlay contact sheet for eyeballing label correctness.
//
//   node scripts/synth/sheet.mjs <run dir> [--seeds 1,2,3] [--out sheet.png]
//
// Per sample: the full render with every label (green = visible, yellow =
// contour, red = hidden), and a 4x nearest-neighbour zoom of the nose and
// eyes with crosshairs on the named fit vertices (nasion, tip, nose base,
// nostril wings, eye corners). Also writes <run dir>/zoom/<seed>.png.
// Drawing happens in a headless browser page (no image libraries needed).
import {chromium} from 'playwright-core'
import {readFile,writeFile,mkdir} from 'node:fs/promises'
import {join} from 'node:path'
import {parseArgs} from 'node:util'

const {values:arg,positionals:[dir]}=parseArgs({allowPositionals:true,options:{seeds:{type:'string'},out:{type:'string'}}})
const vertices=JSON.parse(await readFile(new URL('./vertices.json',import.meta.url),'utf8'))
let rows=(await readFile(join(dir,'labels.jsonl'),'utf8')).trim().split('\n').map(JSON.parse)
if(arg.seeds){const s=arg.seeds.split(',').map(Number);rows=s.map(k=>rows.find(r=>r.seed===k)).filter(Boolean)}
rows=rows.slice(0,24)
const named=Object.entries(vertices.named).flatMap(([name,id])=>[[name,id],[name,vertices.ids[vertices.mirror[vertices.ids.indexOf(id)]]]])
  .map(([name,id])=>[name,vertices.ids.indexOf(id)]).filter(([name,i])=>i>=0&&!/chin|mouth|2$/.test(name))
const samples=await Promise.all(rows.map(async r=>({seed:r.seed,camera:r.spec.camera,expression:Object.keys(r.spec.expression).join('+')||'neutral',
  labels:r.labels,image:'data:image/jpeg;base64,'+(await readFile(join(dir,'img',r.seed+'.jpg'))).toString('base64')})))
const browser=await chromium.launch({...process.env.CHROME?{executablePath:process.env.CHROME}:{channel:'chromium'},headless:true,
  args:['--no-sandbox','--headless=new'],env:{...process.env,DISPLAY:'',WAYLAND_DISPLAY:''}})
try{
  const page=await browser.newPage()
  const result=await page.evaluate(async({samples,named,region})=>{
    const colors=['#ff3355','#ffd400','#00ff66']
    const zoomed=[]
    const tiles=[]
    for(const s of samples){
      const img=new Image();img.src=s.image;await img.decode()
      const n=img.width,Z=4
      // Zoom box around the nose and eye-corner labels.
      let x0=1e9,y0=1e9,x1=-1e9,y1=-1e9
      for(const [,i] of named){const [x,y]=s.labels[i];x0=Math.min(x0,x);y0=Math.min(y0,y);x1=Math.max(x1,x);y1=Math.max(y1,y)}
      const side=Math.ceil(Math.max(x1-x0,y1-y0)+12),bx=Math.floor((x0+x1)/2-side/2),by=Math.floor((y0+y1)/2-side/2)
      const tile=document.createElement('canvas');tile.width=n+side*Z;tile.height=Math.max(n,side*Z)+22
      const g=tile.getContext('2d')
      g.fillStyle='#111';g.fillRect(0,0,tile.width,tile.height)
      g.drawImage(img,0,22)
      for(const [i,l] of s.labels.entries()){g.fillStyle=colors[l[2]];g.fillRect(l[0]-.75,22+l[1]-.75,1.5,1.5)}
      g.strokeStyle='#fff';g.strokeRect(bx+.5,22+by+.5,side,side)
      g.imageSmoothingEnabled=false
      g.drawImage(img,bx,by,side,side,n,22,side*Z,side*Z)
      const zx=x=>n+(x-bx)*Z,zy=y=>22+(y-by)*Z
      // Nose labels as small dots, named vertices as crosshairs.
      for(const [i,l] of s.labels.entries())if(region[i]==='nose'){g.fillStyle=colors[l[2]];g.fillRect(zx(l[0])-1,zy(l[1])-1,2,2)}
      for(const [name,i] of named){
        const [x,y,v]=s.labels[i],X=zx(x),Y=zy(y)
        g.strokeStyle=colors[v];g.lineWidth=1
        g.beginPath();g.moveTo(X-7,Y);g.lineTo(X-2,Y);g.moveTo(X+2,Y);g.lineTo(X+7,Y);g.moveTo(X,Y-7);g.lineTo(X,Y-2);g.moveTo(X,Y+2);g.lineTo(X,Y+7);g.stroke()
      }
      g.fillStyle='#fff';g.font='13px monospace'
      const c=s.camera
      g.fillText(`seed ${s.seed}  d ${c.distance.toFixed(2)}m  f ${c.focal.toFixed(0)}mm  yaw ${c.yaw.toFixed(0)}  pitch ${c.pitch.toFixed(0)}  ${s.expression.slice(0,40)}`,4,15)
      tiles.push(tile)
      zoomed.push(tile.toDataURL('image/png'))
    }
    const cols=Math.min(3,tiles.length),w=Math.max(...tiles.map(t=>t.width)),h=Math.max(...tiles.map(t=>t.height))
    const sheet=document.createElement('canvas');sheet.width=cols*w;sheet.height=Math.ceil(tiles.length/cols)*h
    const g=sheet.getContext('2d');g.fillStyle='#000';g.fillRect(0,0,sheet.width,sheet.height)
    tiles.forEach((t,k)=>g.drawImage(t,(k%cols)*w,Math.floor(k/cols)*h))
    return {sheet:sheet.toDataURL('image/png'),zoomed}
  },{samples,named,region:vertices.region})
  await mkdir(join(dir,'zoom'),{recursive:true})
  for(const [k,z] of result.zoomed.entries())await writeFile(join(dir,'zoom',samples[k].seed+'.png'),Buffer.from(z.split(',')[1],'base64'))
  const out=arg.out||join(dir,'sheet.png')
  await writeFile(out,Buffer.from(result.sheet.split(',')[1],'base64'))
  console.log(out)
}finally{await browser.close()}
