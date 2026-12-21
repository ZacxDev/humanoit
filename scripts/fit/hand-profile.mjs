// node scripts/fit/hand-profile.mjs marks.json photo.png before.png [after.png] [--overlay]
// {"mask":"alpha","fingers":{"left.index":[[64,30],[62,85],13]}}
// Finger marks are the PIP, DIP and optional approximate shaft radius in pixels.
import {readFile,writeFile} from 'node:fs/promises'
import {pathToFileURL} from 'node:url'
import {join} from 'node:path'
import {decodePair,pairFolder} from './compare.mjs'

// Runs in an offline page or directly on synthetic pixel buffers.
export function handProfiles({options,images=globalThis.fitImages,overlay=false}){
  const {width,height}=images[0]
  if(![2,3].includes(images.length)||images.some(im=>im.width!==width||im.height!==height||im.data.length!==4*width*height))
    throw Error('Register two or three RGBA images of identical dimensions.')
  const {mask,threshold=128,fingers}=options??{}
  if(!['alpha','light','dark'].includes(mask)||!Number.isInteger(threshold)||threshold<1||threshold>255||
    Object.keys(options).some(k=>!['mask','threshold','fingers'].includes(k)))
    throw Error('Use mask alpha, light or dark, optional threshold 1–255 and fingers.')
  if(mask==='alpha'&&images.some(({data})=>!data.some((value,i)=>i%4===3&&value<threshold)))
    throw Error('Alpha mode needs transparent background below the threshold in every image. For opaque images use light or dark.')
  if(!fingers||typeof fingers!=='object'||Array.isArray(fingers)||!Object.keys(fingers).length)
    throw Error('Mark visible long fingers as {name:[pip,dip,radiusPx?]}.')
  const inside=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&p[0]>=0&&p[0]<width&&p[1]>=0&&p[1]<height
  const luma=(d,i)=>(2126*d[i]+7152*d[i+1]+722*d[i+2])/10000
  const buffers=images.map(im=>im.data)
  const canvas=overlay?document.createElement('canvas'):null
  if(canvas){canvas.width=width*images.length;canvas.height=height}
  const ctx=canvas?.getContext('2d')
  if(ctx)images.forEach((im,i)=>ctx.putImageData(im,width*i,0))
  const roles=['reference','before','after'].slice(0,images.length)
  const mean=list=>list.reduce((sum,n)=>sum+n,0)/list.length
  const median=list=>list.sort((a,b)=>a-b)[Math.floor(list.length/2)]

  function profile([name,marks]){
    if(!name.trim()||!Array.isArray(marks)||![2,3].includes(marks.length)||!inside(marks[0])||!inside(marks[1]))
      throw Error(name+' needs PIP and DIP image coordinates, then optional shaft radius.')
    const [[x,y],[x1,y1]]=marks
    const dx=x1-x,dy=y1-y,len=Math.hypot(dx,dy),radius=marks[2]??.26*len
    if(len<10||!Number.isFinite(radius)||radius<4||radius>Math.min(512,Math.max(width,height))||marks[2]===null)
      throw Error(name+' needs a separated PIP and DIP (10+ px), shaft radius 4–512 px and a visible segment.')
    // Keep the across-axis direction stable when a finger points up or left.
    const horizontal=Math.abs(dy)>=Math.abs(dx)
    const sign=Math.sign(horizontal?dy:-dx)
    const nx=sign*dy/len,ny=-sign*dx/len
    function pixel(t,s){
      const u=Math.floor(x+dx*t+nx*s),v=Math.floor(y+dy*t+ny*s)
      return u<0||v<0||u>=width||v>=height?-1:4*(v*width+u)
    }
    function skin(d,i){
      return i>=0&&d[i+3]>0&&(mask==='alpha'?d[i+3]>=threshold:
        mask==='light'?luma(d,i)>=threshold:luma(d,i)<threshold)
    }

    // Interpolate the threshold crossing. One full pixel at either edge of a
    // narrow shaft can otherwise dominate a small change in the width ratio.
    function level(d,t,s){
      const u=x+dx*t+nx*s-.5,v=y+dy*t+ny*s-.5
      const a=Math.floor(u),b=Math.floor(v),p=u-a,q=v-b
      if(a<0||b<0||a+1>=width||b+1>=height)return null
      const i=4*(b*width+a)
      function distance(i){
        if(mask==='alpha')return d[i+3]-(threshold-.5)
        if(!d[i+3])return -threshold
        return mask==='light'?luma(d,i)-threshold+1e-8:threshold-luma(d,i)
      }
      const lerp=j=>(1-p)*distance(j)+p*distance(j+4)
      return (1-q)*lerp(i)+q*lerp(i+width*4)
    }
    // Follow the connected interval through the marked center only.
    function section(d,t){
      const widths=[],centers=[]
      for(let k=-2;k<=2;k++){
        const row=t+k*.08*radius/len
        const center=level(d,row,0)
        if(!(center>0))continue
        function edge(dir){
          let prev=center
          for(let offset=.5;offset<=radius*1.7;offset+=.5){
            const current=level(d,row,dir*offset)
            if(current===null)return null
            if(current<=0)return dir*(offset-.5+.5*prev/(prev-current))
            prev=current
          }
          return null
        }
        const left=edge(-1),right=edge(1)
        if(left===null||right===null)continue
        widths.push(right-left)
        centers.push((right+left)/2)
      }
      return widths.length<3?null:{widthPx:median(widths),centerPx:median(centers)}
    }
    // Both flanks must be interior skin in EVERY frame. Use one immutable set
    // of sample coordinates for all variants so a moving shadow can't win by
    // hiding its worst pixels in just one of the comparisons.
    const pairs=[],margin=Math.max(1,Math.min(8,Math.round(radius*.15)))
    function common(i){
      if(i<0)return false
      const u=i/4%width,v=Math.floor(i/4/width)
      if(u<margin||v<margin||u+margin>=width||v+margin>=height)return false
      for(let a=-margin;a<=margin;a++)for(let b=-margin;b<=margin;b++)
        if(!buffers.every(d=>skin(d,i+4*(a*width+b))))return false
      return true
    }
    for(let k=Math.ceil(.22*len);k<=.94*len;k++){
      for(let s=0;s<=Math.ceil(.60*radius);s++){
        const a=pixel(k/len,-s),b=pixel(k/len,s)
        if(!common(a)||!common(b))break
        if(s>=Math.ceil(.30*radius))pairs.push([a,b])
      }
    }
    if(ctx){
      for(const [a,b] of pairs)images.forEach((_,j)=>{
        for(const i of [a,b]){
          ctx.fillStyle=i===a?'#00f0ff':'#ff328f'
          ctx.fillRect(i/4%width+j*width,Math.floor(i/4/width),1,1)
        }
      })
    }
    function colors(d){
      if(pairs.length<8)return null
      function difference(read,shift=0){
        return mean(pairs.map(([a,b])=>read(d,b+shift)-read(d,a+shift)))
      }
      // One pixel to either side remains inside the common eroded skin.
      const rg=(d,i)=>d[i]-d[i+1],step=horizontal?4:4*width
      const samples=[-step,0,step].map(shift=>difference(rg,shift))
      return {
        meanLuma:mean(pairs.map(([a,b])=>(luma(d,a)+luma(d,b))/2)),
        luma:difference(luma),
        redGreen:samples[1],
        redGreenRange:[Math.min(...samples),Math.max(...samples)],
        blueGreen:difference((d,i)=>d[i+2]-d[i+1])
      }
    }
    const values=buffers.map(d=>{
      const pip=section(d,0),shaft=section(d,.5)
      return {pip,shaft,pipToShaft:pip&&shaft?pip.widthPx/shaft.widthPx:null,skin:colors(d)}
    })
    if(ctx)values.forEach(({pip,shaft},j)=>{
      for(const [mark,t] of [[pip,0],[shaft,.5]]){
        if(!mark)continue
        ctx.fillStyle='#ffea28'
        for(let s=-mark.widthPx/2;s<=mark.widthPx/2;s+=.5){
          const i=pixel(t,s+mark.centerPx)
          if(i>=0)ctx.fillRect(i/4%width+j*width,Math.floor(i/4/width),1,1)
        }
      }
    })
    const [ref]=values
    for(const v of values.slice(1)){
      v.ratioErrorPp=ref.pipToShaft!==null&&v.pipToShaft!==null?100*(v.pipToShaft-ref.pipToShaft):null
      v.pipDriftPx=ref.pip&&v.pip?v.pip.centerPx-ref.pip.centerPx:null
      v.skinDelta=ref.skin?Object.fromEntries(['luma','meanLuma','redGreen','blueGreen'].map(k=>[k,v.skin[k]-ref.skin[k]])):null
    }
    return [name,{axis:horizontal?'right minus left':'bottom minus top',radiusPx:radius,pairs:pairs.length,
      ...Object.fromEntries(roles.map((role,i)=>[role,values[i]]))}]
  }

  const measured=Object.fromEntries(Object.entries(fingers).map(profile))
  function summary(role){
    const entries=Object.entries(measured)
    const widths=entries.filter(([,p])=>roles.every(r=>p[r].pipToShaft!==null))
    const colors=entries.filter(([,p])=>p[role].skin)
    const direction=({redGreenRange:[lo,hi]})=>lo>1?1:hi<-1?-1:0
    const reversed=[],uncertain=[]
    for(const [name,p] of colors){
      const sign=direction(p.reference.skin)*direction(p[role].skin)
      if(sign<0)reversed.push(name)
      if(!sign)uncertain.push(name)
    }
    function worst(list,get){
      const score=([,p])=>Math.abs(get(p[role]))
      return list.length?list.reduce((a,b)=>score(a)>=score(b)?a:b)[0]:null
    }
    return {widths:widths.length,gradients:colors.length,reversedRedGreen:reversed,uncertainRedGreen:uncertain,
      missingWidths:entries.filter(([,p])=>roles.some(r=>p[r].pipToShaft===null)).map(([name])=>name),
      missingGradients:entries.filter(([,p])=>!p[role].skin).map(([name])=>name),
      worstRatio:worst(widths,v=>v.ratioErrorPp),worstRedGreen:worst(colors,v=>v.skinDelta.redGreen),
      meanAbsRatioErrorPp:widths.length?mean(widths.map(([,p])=>Math.abs(p[role].ratioErrorPp))):null,
      meanAbsGradientError:colors.length?mean(colors.map(([,p])=>Math.abs(p[role].skinDelta.redGreen))):null}
  }
  if(overlay)globalThis.handOverlay=canvas
  return {summary:Object.fromEntries(roles.slice(1).map(role=>[role,summary(role)])),fingers:measured}
}

async function run(args){
  const overlay=args.at(-1)==='--overlay'
  if(overlay)args.pop()
  const [config,reference,before,after,...extra]=args
  if(!before||extra.length)throw Error('Use marks.json photo.png before.png [after.png] [--overlay]')
  const options=JSON.parse(await readFile(config,'utf8'))
  const {chromium}=await import('playwright-core')
  const browser=await chromium.launch({channel:'chrome'})
  try{
    const page=await browser.newPage({offline:true})
    const {width,height,sha256}=await decodePair(page,{reference,render:before})
    const hashes={reference:sha256.reference,before:sha256.render}
    if(after){
      await page.evaluate(()=>{globalThis.beforeImage=globalThis.fitImages[1]})
      const next=await decodePair(page,{reference,render:after})
      if(next.sha256.reference!==hashes.reference)throw Error('Reference changed during comparison.')
      hashes.after=next.sha256.render
      await page.evaluate(()=>globalThis.fitImages.splice(1,0,globalThis.beforeImage))
    }
    const result=await page.evaluate(handProfiles,{options,overlay})
    if(overlay){
      const png=await page.evaluate(()=>globalThis.handOverlay.toDataURL().split(',')[1])
      if(!png)throw Error('Overlay too large. Crop all inputs to the same area.')
      result.overlay=join(await pairFolder(),'samples.png')
      await writeFile(result.overlay,Buffer.from(png,'base64'),{mode:0o600,flag:'wx'})
    }
    console.log(JSON.stringify({...result,width,height,sha256:hashes,options},null,2))
  }finally{await browser.close()}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
  run(process.argv.slice(2)).catch(e=>{console.error(e.message);process.exitCode=1})
