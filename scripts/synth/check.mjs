// Summarise the label check of a run made with --check: pixel error (label
// to the pixel whose drawn world position is nearest the vertex) and depth
// residual, overall, per region and for the named fit vertices.
//
//   node scripts/synth/check.mjs /tmp/synth/run1 [--max-median 0.75]
// Exits 1 when the overall median pixel error exceeds --max-median.
import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {parseArgs} from 'node:util'

const {values:arg,positionals:[dir]}=parseArgs({allowPositionals:true,options:{'max-median':{type:'string',default:'0.75'}}})
const vertices=JSON.parse(await readFile(new URL('./vertices.json',import.meta.url),'utf8'))
const rows=(await readFile(join(dir,'labels.jsonl'),'utf8')).trim().split('\n').map(JSON.parse).filter(r=>r.pixel)
const q=(a,f)=>{const s=[...a].sort((x,y)=>x-y);return s.length?s[Math.min(s.length-1,Math.floor(f*s.length))]:NaN}
const stat=a=>({n:a.length,median:+q(a,.5).toFixed(3),p95:+q(a,.95).toFixed(3),max:+Math.max(...a).toFixed(3)})
const byRegion={},named={},all=[],residual=[],contour=[]
const nameOf=Object.fromEntries(Object.entries(vertices.named).map(([k,v])=>[v,k]))
for(const r of rows)r.pixel.forEach((e,i)=>{
  if(e===null)return
  if(r.labels[i][2]!==2){contour.push(e);return}
  all.push(e);residual.push(Math.abs(r.residual[i])*1000)
  ;(byRegion[vertices.region[i]]??=[]).push(e)
  const id=vertices.ids[i],name=nameOf[id]??nameOf[vertices.ids[vertices.mirror[i]]]
  if(name)(named[name]??=[]).push(e)
})
// pixelError: labels visible at their own pixel (state 2). Contour labels
// (state 1) are reported apart: their nearest drawn pixel can be across
// the silhouette, so their error says little about the projection.
const report={samples:rows.length,pixelError:stat(all),contourPixelError:stat(contour),depthResidualMm:stat(residual),
  over1px:+(all.filter(e=>e>1).length/all.length).toFixed(4),
  regions:Object.fromEntries(Object.entries(byRegion).map(([k,v])=>[k,stat(v)])),
  named:Object.fromEntries(Object.entries(named).map(([k,v])=>[k,stat(v)]))}
console.log(JSON.stringify(report,null,1))
if(!(report.pixelError.median<=+arg['max-median']))process.exitCode=1
