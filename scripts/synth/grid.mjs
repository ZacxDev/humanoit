// Plain contact sheet (no overlays) of random samples from tar shards.
//
//   node scripts/synth/grid.mjs <dataset dir> [--n 48] [--seed 1] [--out sheet.png] [--cols 8]
//
// Samples are drawn uniformly over all shards with a seeded generator, and
// shown as written (after augmentation), with the seed under each tile.
import {chromium} from 'playwright-core'
import {readFile,writeFile,readdir} from 'node:fs/promises'
import {join} from 'node:path'
import {parseArgs} from 'node:util'
import {readSamples} from './shards.js'
import {rng} from './sample.js'

const {values:arg,positionals:[dir]}=parseArgs({allowPositionals:true,options:{n:{type:'string',default:'48'},seed:{type:'string',default:'1'},
  out:{type:'string'},cols:{type:'string',default:'8'}}})
const files=(await readdir(dir)).filter(f=>/^shard-\d+\.tar$/.test(f)).sort()
const r=rng(+arg.seed),picks=new Map()
for(let k=0;k<+arg.n;k++){const f=files[Math.floor(r()*files.length)];picks.set(f,(picks.get(f)||0)+1)}
const tiles=[]
for(const [f,n] of picks){
  const samples=readSamples(new Uint8Array(await readFile(join(dir,f))))
  for(let k=0;k<n;k++){const s=samples[Math.floor(r()*samples.length)];tiles.push({seed:s.meta.seed,src:'data:image/jpeg;base64,'+Buffer.from(s.jpeg).toString('base64')})}
}
const browser=await chromium.launch({...process.env.CHROME?{executablePath:process.env.CHROME}:{channel:'chromium'},headless:true,
  args:['--no-sandbox','--headless=new'],env:{...process.env,DISPLAY:'',WAYLAND_DISPLAY:''}})
try{
  const page=await browser.newPage()
  const png=await page.evaluate(async({tiles,cols})=>{
    const imgs=await Promise.all(tiles.map(async t=>{const i=new Image();i.src=t.src;await i.decode();return i}))
    const S=imgs[0].width,c=document.createElement('canvas')
    c.width=cols*S;c.height=Math.ceil(imgs.length/cols)*(S+16)
    const g=c.getContext('2d');g.fillStyle='#000';g.fillRect(0,0,c.width,c.height)
    imgs.forEach((im,k)=>{const x=(k%cols)*S,y=Math.floor(k/cols)*(S+16);g.drawImage(im,x,y);g.fillStyle='#ddd';g.font='12px monospace';g.fillText('seed '+tiles[k].seed,x+4,y+S+12)})
    return c.toDataURL('image/png')
  },{tiles,cols:+arg.cols})
  const out=arg.out||join(dir,'sheet.png')
  await writeFile(out,Buffer.from(png.split(',')[1],'base64'))
  console.log(out,tiles.length)
}finally{await browser.close()}
