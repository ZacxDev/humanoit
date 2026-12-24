// Eye span units. In both frames y increases downwards from the eye line.
// Missing image support stays missing, including cropped tips.
const W=72,H=120,S=24,eyeRow=48
export function grid(mask,points,unit=1){
  const a=points?.[33],b=points?.[263]
  if(!a||!b||!mask?.data)return null
  const {width:w,height:h,data}=mask
  const dx=b.x-a.x,dy=b.y-a.y
  if(!(Math.hypot(dx,dy)>0))return null
  return Array.from({length:W*H},(_,i)=>{
    const x=(i%W+.5-W/2)/S,y=(Math.floor(i/W)+.5-eyeRow)/S
    const u=Math.floor(w/2+h*((a.x+b.x)/2+x*dx+y*dy))
    const v=Math.floor(h*(.5-(a.y+b.y)/2-x*dy+y*dx))
    return u>=0&&u<w&&v>=0&&v<h?data[v*w+u]/unit:null
  })
}

const mean=a=>a.length?a.reduce((x,y)=>x+y,0)/a.length:null
function describe(a){
  function box(x,y,w,h){
    y+=eyeRow-36
    const samples=[]
    for(let j=y;j<y+h;j++)for(let i=x;i<x+w;i++){
      const v=a[j*W+i]
      if(v!=null)samples.push(v)
    }
    return samples.length>=w*h*.8?mean(samples):null
  }
  // A part is identifiable only if a gap has hair on both sides.
  const top=Array.from({length:12},(_,i)=>box(18+i*3,11,3,8))
  const gap=top.indexOf(Math.min(...top))
  const part=!top.includes(null)&&gap>0&&gap<11&&Math.min(top[gap-1],top[gap+1])-top[gap]>.15?(gap+.5)/12:null
  let crown=null
  for(let y=36-eyeRow;y<36;y++){
    const v=box(24,y,24,1)
    if(v==null)continue
    if(v>.1){if(y>36-eyeRow&&box(24,y-1,24,1)!=null)crown=(36-y)/S;break}
  }
  // Connected groups below the chin. Separated lateral clusters on
  // both sides suggest tails, but cannot prove that the hair is tied.
  const endsBand=Array.from({length:W},(_,x)=>box(x,65,1,12))
  let ends=null,tails=null
  if(!endsBand.includes(null)){
    const groups=[]
    for(let x=0;x<W;x++)if(endsBand[x]>.2){
      const start=x
      while(endsBand[x+1]>.2)x++
      if(x>start)groups.push((start+x)/2)
    }
    ends=groups.length
    // Two curtains alone are weak evidence. Look for a constriction
    // between cheek and chin, followed by fuller ends on each side.
    const pinched=x=>{
      const low=box(x,65,28,12)
      const neck=[45,50,55,60].map(y=>box(x,y,28,5))
      return low!=null&&!neck.includes(null)&&Math.min(...neck)<low*.6
    }
    tails=ends===2&&groups[0]<24&&groups[1]>47&&pinched(0)&&pinched(44)
  }
  return {part,crown,ends,tails,
    fringe:Array.from({length:8},(_,i)=>box(24+3*i,18,3,16)),
    sides:[box(0,18,18,44),box(54,18,18,44)],
    eyes:[box(23,33,10,5),box(39,33,10,5)],
    face:[box(21,38,7,10),box(44,38,7,10),box(23,48,6,9),box(43,48,6,9)]}
}

function distance(a,b){
  const errors=a.flatMap((x,i)=>x==null||b[i]==null?[]:[Math.abs(x-b[i])])
  return mean(errors)
}
export function compareMasks(source,render){
  if(!source||!render)return null
  let overlap=0,union=0,photoMass=0,renderMass=0
  const a=[],b=[]
  for(let i=0;i<W*H;i++){
    const x=source[i],y=render[i]
    if(x==null||y==null){a.push(null);b.push(null);continue}
    a.push(x);b.push(y)
    photoMass+=x;renderMass+=y
    overlap+=Math.min(x,y);union+=Math.max(x,y)
  }
  if(!(Math.min(photoMass,renderMass)>S*S*.1))return null
  const photo=describe(a),style=describe(b)
  const error=k=>distance(photo[k],style[k])
  const iou=overlap/union,fringe=error('fringe'),coverage=error('face'),volume=error('sides')
  if(fringe==null||coverage==null||[...photo.face,...photo.eyes,...photo.fringe].includes(null))return null
  const details=['crown','part','ends','tails'].flatMap(k=>{
    if(photo[k]==null)return []
    if(style[k]==null)return [.5]
    return [Math.min(1,Math.abs(photo[k]-style[k])/(k==='ends'?3:1))]
  })
  const loss=.35*(1-iou)+.25*fringe+.25*coverage+.1*(volume??0)+.05*(mean(details)??0)
  return {photo,style,iou,fringe,coverage,volume,loss}
}

export function preferPreset(draft,preset){
  if(!draft||!preset||draft.loss-preset.loss<.05||preset.iou<draft.iou-.02)return false
  // Reject new obstructions locally, even if silhouette agreement improves.
  for(const k of ['eyes','face','fringe']){
    if(preset.style[k].some((v,i)=>v>Math.max(preset.photo[k][i],draft.style[k][i])+.05))return false
  }
  return preset.coverage<=draft.coverage+.02&&preset.fringe<=draft.fringe+.02
}
