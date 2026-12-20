// node scripts/fit/foot-seams.mjs study.json [--details] [--overlay]
// Use registered PNGs. See skills/humanoit-feet/SKILL.md for the study format.
import {readFile,writeFile,rm} from 'node:fs/promises'
import {dirname,join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {decodePair,pairFolder} from './compare.mjs'

// Sent as a function to an offline browser. The decoded pixels never leave the page.
export function footSeams({images=globalThis.fitImages,seams,radius=14,slices=9,mode='shade',
  referenceNails={},renderNails={},details=false}){
  const {width,height}=images[0]
  if(images.length!==2||images.some(im=>im.width!==width||im.height!==height||im.data.length!==4*width*height))
    throw Error('Register two same-size RGBA images.')
  if(!Number.isInteger(radius)||radius<6||radius>Math.max(width,height)||
     !Number.isInteger(slices)||slices<2||slices>100||!['shade','alpha'].includes(mode))
    throw Error('Use a radius of at least 6 px, 2–100 slices and shade or alpha mode.')
  if(mode==='alpha'&&images.some(({data})=>!data.some((v,i)=>i%4===3&&v<128)))
    throw Error('Alpha mode requires two cutouts with transparent background.')
  const dict=v=>v&&typeof v==='object'&&!Array.isArray(v)
  if(!dict(seams)||!Object.keys(seams).length||!dict(referenceNails)||!dict(renderNails))
    throw Error('Provide named seams and optionally named nail axes.')
  const median=values=>{
    const ordered=values.slice().sort((a,b)=>a-b)
    return (ordered[Math.floor((ordered.length-1)/2)]+ordered[Math.floor(ordered.length/2)])/2
  }
  function line(pair,name){
    if(!Array.isArray(pair)||pair.length!==2||!pair.every(p=>Array.isArray(p)&&p.length===2&&
       p.every(Number.isFinite)&&p[0]>=0&&p[1]>=0&&p[0]<=width-1&&p[1]<=height-1))
      throw Error('Mark '+name+' as two [x,y] pixels in the image.')
    const [[x,y],[endX,endY]]=pair,dx=endX-x,dy=endY-y,len=Math.hypot(dx,dy)
    if(len<1)throw Error('Two distinct endpoints required for '+name)
    return {x,y,dx,dy,len}
  }

  // Sample a one-pixel pitch along the transverse axis. A seam going down
  // the image has a positive transverse direction toward image right.
  function sample(data,x,y){
    if(x<0||y<0||x>width-1||y>height-1)return null
    const i=Math.floor(x),j=Math.floor(y)
    let sum=0
    for(let u=i;u<=i+1;u++)for(let v=j;v<=j+1;v++){
      const w=(1-Math.abs(u-x))*(1-Math.abs(v-y))
      if(!w)continue
      const k=4*(v*width+u)
      if(mode==='alpha')sum+=w*data[k+3]
      else{
        if(data[k+3]<255)return null
        sum+=w*(.2126*data[k]+.7152*data[k+1]+.0722*data[k+2])
      }
    }
    return sum
  }
  function profile(data,x,y,nx,ny){
    const row=[]
    for(let i=-radius;i<=radius;i++){
      const v=sample(data,x+i*nx,y+i*ny)
      if(v===null)return {issue:'outside image or nonopaque shade'}
      row.push(v)
    }
    const last=row.length-1
    // Estimate local lighting from both shoulders, including a gentle ramp.
    const left=median(row.slice(0,3)),right=median(row.slice(-3))
    const darkness=row.map((v,i)=>mode==='alpha'?255-v:left+(right-left)*(i-1)/(last-2)-v)
    const depth=darkness.reduce((m,v)=>Math.max(m,v),0)
    if(mode==='shade'&&depth<8)return {issue:'low contrast'}
    const threshold=mode==='alpha'?127.5:depth/2
    const a=darkness.findIndex(d=>d>=threshold),b=darkness.findLastIndex(d=>d>=threshold)
    if(a<0)return {width:0,offset:null,depth}
    if(a<3||b>last-3)return {issue:'clipped profile'}
    if(darkness.slice(a,b+1).some(d=>d<threshold))return {issue:'multiple troughs'}
    // Interpolate both half-depth crossings, including fractional pixels.
    const edge=(i,j)=>i+(j-i)*(darkness[i]-threshold)/(darkness[i]-darkness[j])
    const lo=edge(a,a-1),hi=edge(b,b+1)
    return {width:hi-lo,offset:(hi+lo)/2-radius,depth}
  }
  function compare([name,pair]){
    const {x,y,dx,dy,len}=line(pair,name),nx=dy/len,ny=-dx/len
    const rows=Array.from({length:slices},(_,i)=>{
      const t=i/(slices-1),at=[x+t*dx,y+t*dy]
      const [reference,render]=images.map(im=>profile(im.data,...at,nx,ny))
      return {at,reference,render}
    })
    function summary(field){
      const paired=rows.filter(r=>Number.isFinite(r.render[field])&&Number.isFinite(r.reference[field]))
      if(!paired.length)return null
      const delta=r=>r.render[field]-r.reference[field]
      const worst=paired.reduce((a,b)=>Math.abs(delta(a))>=Math.abs(delta(b))?a:b)
      return {n:paired.length,medianDelta:median(paired.map(delta)),worstDelta:delta(worst),at:worst.at,
        reference:worst.reference[field],render:worst.render[field]}
    }
    const skipped=rows.filter(r=>r.reference.issue||r.render.issue).map(r=>
      ({at:r.at,reference:r.reference.issue,render:r.render.issue}))
    return [name,{normal:[nx,ny],widthPx:summary('width'),centerPx:summary('offset'),
      contrast:mode==='shade'?summary('depth'):undefined,skipped,rows:details?rows:undefined}]
  }
  function axis(name){
    const a=line(referenceNails[name],name),b=line(renderNails[name],name)
    const dx=b.x+b.dx/2-a.x-a.dx/2,dy=b.y+b.dy/2-a.y-a.dy/2
    return [name,{dx,dy,shiftPx:Math.hypot(dx,dy),
      clockwiseDeg:Math.atan2(a.dx*b.dy-a.dy*b.dx,a.dx*b.dx+a.dy*b.dy)*180/Math.PI}]
  }
  const names=new Set([...Object.keys(referenceNails),...Object.keys(renderNails)])
  return {mode,slices,radius,seams:Object.fromEntries(Object.entries(seams).map(compare)),
    nails:names.size?Object.fromEntries([...names].map(axis)):null}
}

// Relative to a previous render, compare exactly the same valid sections.
// A closed alpha gap has a usable width but no meaningful center.
export function changes(before,after){
  const deltas=Object.entries(after.seams).map(([name,{rows}])=>{
    const old=before.seams[name].rows
    function errorChange(field){
      let n=0,sum=0
      rows.forEach(({reference,render},i)=>{
        const a=old[i].render[field],b=render[field],v=reference[field]
        if(![a,b,v].every(Number.isFinite))return
        sum+=Math.abs(b-v)-Math.abs(a-v)
        n++
      })
      return n?{n,deltaMAE:sum/n}:null
    }
    const widthPx=errorChange('width'),centerPx=errorChange('offset')
    return [name,{widthPx,centerPx,tradeoff:widthPx&&centerPx&&widthPx.n===centerPx.n?
      widthPx.deltaMAE*centerPx.deltaMAE<0:null}]
  })
  return {seams:Object.fromEntries(deltas),nails:after.nails?Object.fromEntries(
    Object.entries(after.nails).map(([name,nail])=>[name,{
      shiftPx:nail.shiftPx-before.nails[name].shiftPx,
      tiltDeg:Math.abs(nail.clockwiseDeg)-Math.abs(before.nails[name].clockwiseDeg)
    }])):null}
}

function draw({seams,referenceNails,renderNails}){
  const images=globalThis.fitImages,{width,height}=images[0]
  const canvas=document.createElement('canvas')
  canvas.width=width*2;canvas.height=height
  const ctx=canvas.getContext('2d')
  const stroke=([x,y],[u,v],color)=>{
    ctx.strokeStyle=color
    ctx.beginPath();ctx.moveTo(x+.5,y+.5);ctx.lineTo(u+.5,v+.5);ctx.stroke()
  }
  images.forEach((image,i)=>{
    ctx.putImageData(image,width*i,0)
    ctx.save()
    ctx.translate(width*i,0)
    for(const {normal:[nx,ny],rows} of Object.values(seams)){
      for(const row of rows){
        const [x,y]=row.at,{width:w,offset,issue}=i?row.render:row.reference
        const at=t=>[x+t*nx,y+t*ny]
        if(issue)stroke(at(-2),at(2),'#ff0040')
        else if(w)stroke(at(offset-w/2),at(offset+w/2),'#00ffff')
        else stroke(at(-1),at(1),'#fff500')
      }
    }
    for(const [root,tip] of Object.values((i?renderNails:referenceNails)??{}))stroke(root,tip,'#35f23d')
    ctx.restore()
  })
  return canvas.toDataURL().split(',')[1]
}

export async function study(file,details=false,overlay=false){
  const config=JSON.parse(await readFile(file,'utf8'))
  const {reference,renders,seams,mode,slices,radius,baseline}=config
  if(!reference?.file||!renders||typeof renders!=='object'||Array.isArray(renders)||!Object.keys(renders).length||
     Object.keys(config).some(k=>!['reference','renders','seams','mode','slices','radius','baseline'].includes(k)))
    throw Error('Expected reference, named renders, seams and optional mode, slices and radius.')
  if(baseline!==undefined&&(typeof baseline!=='string'||!Object.hasOwn(renders,baseline)))
    throw Error('Use the name of a render as baseline.')
  const frames=[reference,...Object.values(renders)]
  if(frames.some(f=>typeof f?.file!=='string'||!f.file.trim()||
    Object.keys(f).some(k=>!['file','cameraKey','nails'].includes(k))))
    throw Error('Each frame needs a PNG file and accepts optional cameraKey and nails.')
  const keys=frames.map(f=>f.cameraKey).filter(k=>k!==undefined)
  if(keys.some(k=>typeof k!=='string'||!k.trim()||k!==keys[0]))
    throw Error('Check the camera keys.')
  const {chromium}=await import('playwright-core')
  const browser=await chromium.launch({channel:'chrome'})
  let folder
  try{
    const page=await browser.newPage({offline:true}),results=[]
    if(overlay)folder=await pairFolder()
    for(const [name,render] of Object.entries(renders)){
      if(!name.trim())throw Error('Name each render.')
      const data=await decodePair(page,{base:dirname(file),reference:reference.file,render:render.file})
      if(results.length&&data.sha256.reference!==results[0][1].sha256.reference)
        throw Error('Reference changed during comparison.')
      const nails={referenceNails:reference.nails,renderNails:render.nails}
      const report=await page.evaluate(footSeams,{seams,radius,slices,mode,...nails,details:true})
      if(overlay){
        const png=await page.evaluate(draw,{seams:report.seams,...nails})
        if(!png)throw Error('Cannot encode the seam overlay.')
        report.overlay=join(folder,(results.length+1)+'.png')
        await writeFile(report.overlay,Buffer.from(png,'base64'),{mode:0o600,flag:'wx'})
      }
      results.push([name,{...data,...report}])
    }
    const reports=Object.fromEntries(results)
    if(baseline)for(const [name,r] of results)if(name!==baseline)
      r.change={baseline,...changes(reports[baseline],r)}
    if(!details)for(const [,r] of results)for(const seam of Object.values(r.seams))delete seam.rows
    return reports
  }catch(error){
    if(folder)await rm(folder,{recursive:true,force:true})
    throw error
  }finally{await browser.close()}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [file,...flags]=process.argv.slice(2)
  if(!file||flags.some(k=>!['--details','--overlay'].includes(k)))
    throw Error('Usage: node scripts/fit/foot-seams.mjs study.json [--details] [--overlay]')
  console.log(JSON.stringify(await study(file,flags.includes('--details'),flags.includes('--overlay')),null,2))
}
