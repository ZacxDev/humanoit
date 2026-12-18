// Distribution report for a shard dataset written by run.mjs --shards.
//
//   node scripts/synth/report.mjs <dataset dir> --params params.json [--out report] [--verify]
//
// Reads <dir>/meta.jsonl (one record per sample, deduplicated by seed) and
// writes <out>.json and <out>.png: per-slider coverage and histograms,
// camera distance / focal / yaw / pitch, the rendered skin L* and clipped
// share (measured before augmentation, see p1-criteria.md), light modes,
// EV, JPEG quality, and the shares of hand occluders, expressions and
// facial hair. --verify also reads every shard back (tar + label decode)
// and counts samples, so the report covers what is on disk.
import {chromium} from 'playwright-core'
import {readFile,writeFile,readdir} from 'node:fs/promises'
import {join} from 'node:path'
import {parseArgs} from 'node:util'
import {readSamples} from './shards.js'

const {values:arg,positionals:[dir]}=parseArgs({allowPositionals:true,options:{params:{type:'string'},out:{type:'string'},verify:{type:'boolean',default:false}}})
const params=JSON.parse(await readFile(arg.params,'utf8'))
const bySeed=new Map()
for(const line of (await readFile(join(dir,'meta.jsonl'),'utf8')).split('\n'))if(line){const r=JSON.parse(line);bySeed.set(r.seed,r)}
const rows=[...bySeed.values()]
const q=(a,f)=>{const s=[...a].sort((x,y)=>x-y);return s[Math.min(s.length-1,Math.floor(f*s.length))]}
const summary=a=>({n:a.length,min:+Math.min(...a).toFixed(3),p5:+q(a,.05).toFixed(3),median:+q(a,.5).toFixed(3),p95:+q(a,.95).toFixed(3),max:+Math.max(...a).toFixed(3)})
function hist(a,lo,hi,bins=20){
  const h=new Array(bins).fill(0)
  for(const v of a)h[Math.min(bins-1,Math.max(0,Math.floor((v-lo)/(hi-lo)*bins)))]++
  return {lo,hi,counts:h}
}
const idOf=p=>p.key+(p.side?':'+p.side:'')
// Sliders: nose sliders are always set; others only when drawn (absent = 0).
const sliders={}
for(const p of params){
  const vals=rows.map(r=>r.spec.sliders[idOf(p)]).filter(v=>v!==undefined)
  if(!vals.length){sliders[idOf(p)]={region:p.region,n:0};continue}
  const h=hist(vals,p.lo,p.hi,10)
  sliders[idOf(p)]={region:p.region,lo:p.lo,hi:p.hi,n:vals.length,min:Math.min(...vals),max:Math.max(...vals),
    coverage:+((Math.max(...vals)-Math.min(...vals))/(p.hi-p.lo)).toFixed(3),emptyDeciles:h.counts.filter(c=>!c).length,deciles:h.counts}
}
const nose=Object.entries(sliders).filter(([,s])=>s.region==='Nose')
const others=Object.entries(sliders).filter(([,s])=>s.region!=='Nose')
const cam=k=>rows.map(r=>r.spec.camera[k])
const L=rows.map(r=>r.measure.skin.L).filter(v=>v!==null)
const clipped=rows.filter(r=>r.measure.skin.clipped).length
const share=f=>+(rows.filter(f).length/rows.length).toFixed(4)
const count=(f)=>{const c={};for(const r of rows){const k=f(r);c[k]=(c[k]||0)+1};return c}
const report={dataset:dir,samples:rows.length,seeds:[Math.min(...bySeed.keys()),Math.max(...bySeed.keys())],
  envs:new Set(rows.map(r=>r.measure.env)).size,
  noseSliders:{count:nose.length,minCoverage:Math.min(...nose.map(([,s])=>s.coverage)),maxEmptyDeciles:Math.max(...nose.map(([,s])=>s.emptyDeciles))},
  otherSliders:{count:others.length,usedShare:+(others.reduce((a,[,s])=>a+s.n,0)/(others.length*rows.length)).toFixed(3),
    minCoverageOfMovable:Math.min(...others.filter(([,s])=>s.n).map(([,s])=>s.coverage))},
  camera:{distance:summary(cam('distance')),focal:summary(cam('focal')),yaw:summary(cam('yaw')),pitch:summary(cam('pitch')),roll:summary(cam('roll')),fill:summary(cam('fill'))},
  skin:{L:summary(L),clippedFaces:clipped,clippedShare:+(clipped/rows.length).toFixed(4),noSkinMeasured:rows.length-L.length,
    definition:'L* = median CIELAB L* over pixels at visible cheek/cheekbone/forehead/nose/chin/jaw labels, tone-mapped, before augmentation; clipped = >10% of those pixels have max(R,G,B) >= 250'},
  shares:{hand:share(r=>r.measure.hand),expression:share(r=>Object.keys(r.spec.expression).some(k=>!/^look[XY]$/.test(k))),
    facialHair:0,facialHairNote:'the rig has no beard or stubble groom; not generated'},
  light:count(r=>r.realism.light.mode),hair:count(r=>r.spec.look.hair),ev:summary(rows.map(r=>r.realism.ev)),jpeg:summary(rows.map(r=>r.realism.camera.jpeg)),
  blurred:share(r=>r.realism.camera.blur>0),vignetted:share(r=>r.realism.camera.vignette>0),
  handOcclusion:(()=>{const h=rows.filter(r=>r.measure.hand),n=rows.filter(r=>!r.measure.hand),m=a=>+(a.reduce((s,r)=>s+r.measure.visibility[0],0)/Math.max(1,a.length)).toFixed(1)
    return {meanHiddenLabelsWithHand:m(h),meanHiddenLabelsWithout:m(n)}})(),
  msPerSample:summary(rows.map(r=>r.ms.total)),
  sliders}
if(arg.verify){
  const files=(await readdir(dir)).filter(f=>/^shard-\d+\.tar$/.test(f)).sort()
  let n=0,bad=0
  const keys=new Set()
  for(const f of files){
    const samples=readSamples(new Uint8Array(await readFile(join(dir,f))))
    for(const s of samples){
      n++;keys.add(+s.key)
      if(!s.jpeg||s.jpeg[0]!==0xff||s.jpeg[1]!==0xd8||!s.labels||s.labels.n!==607||!s.meta||s.meta.seed!==+s.key)bad++
    }
  }
  report.shards={files:files.length,samples:n,bad,uniqueSeeds:keys.size,missingFromMeta:[...keys].filter(k=>!bySeed.has(k)).length,
    missingFromShards:[...bySeed.keys()].filter(k=>!keys.has(k)).length}
}
const out=arg.out||join(dir,'report')
await writeFile(out+'.json',JSON.stringify(report,null,1))
// Histogram sheet.
const panels=[
  ...nose.map(([k,s])=>({title:k,...hist(rows.map(r=>r.spec.sliders[k]),s.lo,s.hi,20)})),
  {title:'distance m (log)',...hist(cam('distance').map(Math.log10),Math.log10(.3),Math.log10(2))},
  {title:'focal mm (log)',...hist(cam('focal').map(Math.log10),Math.log10(24),Math.log10(85))},
  {title:'yaw deg',...hist(cam('yaw'),-30,30)},{title:'pitch deg',...hist(cam('pitch'),-15,15)},
  {title:'skin L*',...hist(L,0,100,25)},{title:'skin clipped share',...hist(rows.map(r=>r.measure.skin.clippedShare??0),0,1,20)},
  {title:'EV',...hist(rows.map(r=>r.realism.ev),-1,1)},{title:'JPEG q',...hist(rows.map(r=>r.realism.camera.jpeg),50,96,23)},
  {title:'hidden labels',...hist(rows.map(r=>r.measure.visibility[0]),0,607,20)}]
const browser=await chromium.launch({...process.env.CHROME?{executablePath:process.env.CHROME}:{channel:'chromium'},headless:true,
  args:['--no-sandbox','--headless=new'],env:{...process.env,DISPLAY:'',WAYLAND_DISPLAY:''}})
try{
  const page=await browser.newPage()
  const png=await page.evaluate(({panels,title})=>{
    const W=300,H=150,cols=6,c=document.createElement('canvas')
    c.width=cols*W;c.height=Math.ceil(panels.length/cols)*H+30
    const g=c.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,c.width,c.height)
    g.fillStyle='#000';g.font='16px sans-serif';g.fillText(title,8,20)
    panels.forEach((p,k)=>{
      const x0=(k%cols)*W+10,y0=30+Math.floor(k/cols)*H+20,w=W-20,h=H-45,m=Math.max(...p.counts)
      g.fillStyle='#222';g.font='12px sans-serif';g.fillText(p.title,x0,y0-4)
      g.fillStyle='#3366aa'
      p.counts.forEach((v,i)=>{const bw=w/p.counts.length,bh=m?v/m*h:0;g.fillRect(x0+i*bw,y0+h-bh,bw-1,bh)})
      g.fillStyle='#555';g.font='10px sans-serif'
      const f=v=>Math.abs(v)<10&&v%1?v.toFixed(2):String(Math.round(v))
      g.fillText(f(p.lo),x0,y0+h+12);g.fillText(f(p.hi),x0+w-24,y0+h+12)
    })
    return c.toDataURL('image/png')
  },{panels,title:`${dir}: ${rows.length} samples`})
  await writeFile(out+'.png',Buffer.from(png.split(',')[1],'base64'))
}finally{await browser.close()}
const {sliders:_,...brief}=report
console.log(JSON.stringify(brief,null,1))
