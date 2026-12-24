// Brush strokes on the frozen neutral Left only. Coordinates in mm.
import {writeFileSync} from 'node:fs'
import {base,anchor,manifest,dir} from './base.mjs'
import {check} from './check.mjs'
const ease=x=>x<=0?0:x>=1?1:x*x*(3-2*x)
const bell=x=>Math.exp(-x*x)
const version=Number(process.argv[2])
if(!Number.isInteger(version)||version<1||version>8)throw Error('Choose stroke set 1–8')
const moves=[]
for(let i=0;i<base.length/3;i++){
  const [x,y,z]=anchor.subarray(i*3,i*3+3).map(v=>v*1000)
  if(version>=4){
    const [px,py,pz]=base.subarray(i*3,i*3+3).map(v=>v*1000)
    if(x<=0||x>=21||y<1520||y>1537.6||z<111||py>=1542)continue
    const border=ease(x/5)*ease((21-x)/6)*ease((y-1520)/4)*ease((z-111)/8)*ease((1542-py)/1.2)
    const pressure=bell((px-9)/7)*ease((y-1522)/8)
    const arc=bell((x-7.8)/7.6)*ease((y-1522)/9)
    const wet=ease((y-1529)/5)
    const pad=bell((x-5.8)/5)*bell((y-1526)/3.3)
    let delta=[0,-4.7*pressure,(1.5*wet-.35)*pressure+1.35*pad]
    if(version===5)delta=[0,-4.9*arc,arc*(2.9*wet-.9)+1.15*pad]
    if(version===6){
      // Flatten the centre seam, press the outer edge, lift the medial pad.
      const press=bell((px-9)/6.3)*ease((y-1523)/7)
      const full=bell((px-5)/5.5)*bell((y-1527)/3.5)
      delta=[-.5*full,-2.55*press+.6*full,.6*press+2.5*full]
    }
    if(version===7){
      // Slide the exposed surface down along a hand-drawn tooth outline.
      const front=116.7-.019*px*px
      const clear=ease((pz-front+.35)/1.6)
      const bite=bell((px-9.3)/6.8)*ease((y-1522)/7)
      const ridge=bell((x-6.5)/7)*bell((y-1526.7)/3.6)
      delta=[0,-3.6*bite*clear,.8*ridge-1.1*clear*bite]
    }
    if(version===8){
      // Two thumb presses below the incisors with a softer bridge
      // across the interdental notch. Lift and round the medial shoulder.
      const central=bell((px-6.1)/3.8)
      const lateral=bell((px-11.6)/3.5)
      const fold=(central+.92*lateral)*ease((y-1522.5)/7)
      const shoulder=bell((px-5.6)/5.9)*bell((y-1526.3)/3.7)
      const bridge=bell((px-8.7)/1.65)*ease((y-1524)/4)
      delta=[-.3*shoulder,-3.55*fold+.72*shoulder+.62*bridge,
        .45*fold+2.25*shoulder+.56*bridge]
    }
    moves.push({i,delta:delta.map(v=>v*.001*border),strength:1})
    continue
  }
  if(x<=0||x>=21||y<1520||y>1536.7||z<116)continue
  const border=ease(x/5)*ease((21-x)/7)*ease((y-1520)/5)*ease((1536.7-y)/3)*ease((z-116)/6)
  const catchLine=bell((x-7.8)/6.8)
  const roll=catchLine*ease((y-1524)/6)
  const pad=bell((x-8.6)/7)*bell((y-1525.5)/2.8)
  let delta=[.4*pad,-3.2*roll-.5*pad,-2.2*roll+2.1*pad]
  if(version===2){
    const slide=bell((x-8)/7.4)*ease((y-1522)/8)
    const rollUnder=bell((y-1528)/2.4)*catchLine
    const pillow=bell((x-6)/6)*bell((y-1525.3)/3.4)
    delta=[-.6*pillow,-4.4*slide,-.65*rollUnder+1.4*pillow+.65*slide]
  }
  if(version===3){
    // More weight beneath the lateral incisor, sweep the ridge toward centre.
    const press=bell((x-10)/6.2)*ease((y-1521)/9)
    const ridge=bell((x-5)/5)*bell((y-1526.5)/3.3)
    delta=[-.9*press,-4.7*press-.7*ridge,.6*press+2.4*ridge]
  }
  moves.push({i,delta:delta.map(v=>v*.001*border),strength:1})
}
const result=base.slice()
for(let pass=0;pass<32;pass++){
  for(const {i,delta,strength} of moves)for(let k=0;k<3;k++)result[3*i+k]=base[3*i+k]+strength*delta[k]
  const {bad,added,flips}=check(result)
  console.log(pass,added,flips)
  if(!bad.size)break
  if(pass===31)throw Error('unsafe')
  for(const m of moves)if(bad.has(m.i))m.strength=m.strength<.001?0:m.strength*.45
}
const name='v'+version
const records=[]
for(const {i} of moves){
  const delta=[0,1,2].map(k=>result[i*3+k]-base[i*3+k])
  if(delta.every(x=>!x))continue
  const b=Buffer.alloc(16)
  b.writeUInt32LE(i)
  delta.forEach((v,k)=>b.writeFloatLE(v,4+k*4))
  records.push(b)
}
writeFileSync(dir+name+'.bin',Buffer.concat(records))
writeFileSync(dir+name+'.json',JSON.stringify({...manifest,file:name+'.bin',recordCount:records.length},null,2))
