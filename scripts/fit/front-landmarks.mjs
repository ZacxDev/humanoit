// Use the same canthus centers in every view. Keep the pupils independent
// of the registration so opposite gaze errors cannot cancel each other.
// detect() may retry on a mirror. It unmirrors the coordinates and keeps
// the detector's IDs, so restore screen-side IDs for the sampled pairs too.
function screenPoints(points,reverse){
  if(!reverse)return points
  const copy=points.slice()
  for(const [a,b] of [[33,263],[133,362],[468,473],[145,374],[159,386],[61,291],[205,425]]){
    copy[a]=points[b]
    copy[b]=points[a]
  }
  return copy
}

export function faceFrame(points,width,height,reverse=false){
  points=screenPoints(points,reverse)
  function mark(id){
    const p=points[id]
    if(!p?.confidence||!Number.isFinite(p.x)||!Number.isFinite(p.y))throw Error('Incomplete front landmarks')
    return [p.x*height+width/2,(.5-p.y)*height]
  }
  const mid=(a,b)=>a.map((v,i)=>(v+b[i])/2)
  const left=mid(mark(33),mark(133)),right=mid(mark(362),mark(263))
  const [x,y]=mid(left,right)
  const dx=right[0]-left[0],dy=right[1]-left[1],span=Math.hypot(dx,dy)
  if(dx<=0||span<20)throw Error('Use a larger, upright frontal crop')
  const scale=180/(span*span)
  const a=scale*dx,b=-scale*dy
  const matrix=[a,b,-b,a,256-a*x+b*y,200-b*x-a*y]
  function mapped(id){
    const [u,v]=mark(id)
    return [a*(u-x)-b*(v-y),b*(u-x)+a*(v-y)]
  }
  function eye(i,j,k){
    const [outer]=mapped(i),[inner]=mapped(j),[pupil]=mapped(k)
    if(Math.abs(inner-outer)<5)throw Error('Check visible eye openings')
    return (pupil-(outer+inner)/2)*Math.sign(inner-outer)
  }
  const measurements={
    leftInward:eye(33,133,468),rightInward:eye(263,362,473),
    leftOpening:mapped(145)[1]-mapped(159)[1],rightOpening:mapped(374)[1]-mapped(386)[1],
    noseBaseY:mapped(2)[1],mouthY:mid(mapped(13),mapped(14))[1],chinY:mapped(152)[1],
    mouthWidth:mapped(291)[0]-mapped(61)[0],lipOpening:mapped(14)[1]-mapped(13)[1]
  }
  return {matrix,measurements}
}

// Measure the detector's actual image, before drawing the normalized tiles.
// Medians resist isolated freckles and highlights. Report missing patches
// separately from geometry so a cropped chin cannot imply zero color error.
export function portraitTones({points,photo}){
  if(!photo)return {}
  const {width,height,ratio,reverse,data}=photo
  points=screenPoints(points,reverse)
  function mark(id){
    const p=points[id]
    return p?.confidence&&Number.isFinite(p.x)&&Number.isFinite(p.y)?
      [(p.x/ratio+.5)*width,(.5-p.y)*height]:null
  }
  const mid=(a,b)=>a&&b&&[(a[0]+b[0])/2,(a[1]+b[1])/2]
  const left=mid(mark(33),mark(133)),right=mid(mark(362),mark(263))
  if(!left||!right)return {}
  const angle=Math.atan2(right[1]-left[1],right[0]-left[0]),c=Math.cos(angle),s=Math.sin(angle)
  const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1])
  const span=distance(left,right)
  function patch(center,rx,ry){
    if(!center||rx<2||ry<2)return
    const [x,y]=center,r=Math.max(rx,ry)
    const luma=[],red=[]
    for(let j=Math.floor(y-r);j<y+r;j++)for(let i=Math.floor(x-r);i<x+r;i++){
      const u=i+.5-x,v=j+.5-y
      if(((c*u+s*v)/rx)**2+((c*v-s*u)/ry)**2>1)continue
      if(i<0||j<0||i>=width||j>=height)return
      const k=4*(j*width+(reverse?width-1-i:i))
      if(data[k+3]!==255)continue
      luma.push(.2126*data[k]+.7152*data[k+1]+.0722*data[k+2])
      red.push(data[k]-data[k+1])
    }
    if(luma.length<Math.max(24,.9*Math.PI*rx*ry))return
    luma.sort((a,b)=>a-b)
    red.sort((a,b)=>a-b)
    const m=Math.floor(luma.length*.5)
    return {light:luma[m],red:red[m],high:luma[Math.floor(luma.length*.9)]-luma[m]}
  }
  const a=patch(mark(205),span*.15,span*.11),b=patch(mark(425),span*.15,span*.11)
  const values={}
  if(a)values.leftCheek=a.light
  if(b)values.rightCheek=b.light
  if(a&&b)values.cheekBalance=a.light-b.light
  const top=mark(14),bottom=mark(17),start=mark(61),end=mark(291)
  if(top&&bottom&&start&&end&&bottom[1]>top[1]){
    const lip=patch(mid(top,bottom),distance(start,end)*.22,distance(top,bottom)*.28)
    if(lip){
      values.lipHighlights=lip.high
      if(a&&b){
        values.lipBrightness=lip.light-(a.light+b.light)/2
        values.lipRedness=lip.red-(a.red+b.red)/2
      }
    }
  }
  return values
}

export function toneDifference(tones,reference){
  return Object.fromEntries(Object.entries(tones).filter(([id])=>Number.isFinite(reference[id]))
    .map(([id,v])=>[id,v-reference[id]]))
}

export async function compareFront(original,frames){
  const {detect}=await import('/src/app/auto-align/detect.js')
  const canvas=document.createElement('canvas'),g=canvas.getContext('2d')
  canvas.width=512*(1+frames.length);canvas.height=668
  g.fillStyle='#17191f';g.fillRect(0,0,canvas.width,canvas.height)
  const rows=[]
  for(const [i,{role,url}] of [{role:'Reference',url:original},...frames].entries()){
    const img=new Image()
    img.src=url
    await img.decode()
    const data=await detect(img,true)
    if(data.error)throw Error(role+' · '+data.error)
    const {matrix,measurements}=faceFrame(data.points,img.naturalWidth,img.naturalHeight,data.retry)
    g.save()
    g.translate(i*512,0)
    g.beginPath();g.rect(0,0,512,630);g.clip()
    g.transform(...matrix);g.drawImage(img,0,0)
    g.restore()
    g.fillStyle='#fff';g.font='18px sans-serif';g.fillText(role,i*512+12,656)
    const delta=i?Object.fromEntries(Object.entries(measurements).map(([id,v])=>[id,v-rows[0].measurements[id]])):null
    const tones=portraitTones(data)
    const toneDelta=i?toneDifference(tones,rows[0].tones):null
    rows.push({role,measurements,delta,tones,toneDelta})
  }
  return {rows,png:canvas.toDataURL().split(',')[1]}
}
