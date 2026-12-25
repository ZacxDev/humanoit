import {toLab} from '../../../src/math/cielab.js'

const mean=a=>a.reduce((x,y)=>x+y,0)/a.length
const median=a=>a.sort((x,y)=>x-y)[a.length>>1]
const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y)

// Five paired samples from temporal to nasal. Project onto the normal
// of the canthal line so roll cannot look like a change in aperture.
export function eyeProfile(face){
  const p=face?.points,photo=face?.photo
  if(!p||!photo)return null
  const out=[]
  for(const [o,i,c,upper,lower] of [
    [33,133,468,[161,160,159,158,157],[163,144,145,153,154]],
    [263,362,473,[388,387,386,385,384],[390,373,374,380,381]]
  ]){
    if([o,i,c,c+1,c+3,...upper,...lower].some(j=>!p[j]?.confidence||!Number.isFinite(p[j].x+p[j].y)))return null
    const w=dist(p[o],p[i]),sign=o===33?1:-1
    if(!(w*photo.height>=30))return null
    const dx=(p[i].x-p[o].x)/w,dy=(p[i].y-p[o].y)/w
    const up=face.retry?-sign:sign
    const y=j=>up*(dx*(p[j].y-p[o].y)-dy*(p[j].x-p[o].x))/w
    const x=j=>(dx*(p[j].x-p[o].x)+dy*(p[j].y-p[o].y))/w
    const gaps=upper.map((j,k)=>y(j)-y(lower[k]))
    const radius=dist(p[c+1],p[c+3])/(2*w)
    if(radius<.1||radius>.35||x(c)<.2||x(c)>.8||gaps[2]<.12||gaps[2]>.6)return null
    // Sample a narrow strip and a parallel skin reference beneath it.
    const strip=offset=>{
      const values=[]
      for(const j of lower)for(const u of [-.03,0,.03])for(const v of [-.012,.012]){
        const h=photo.height
        const col=Math.floor(photo.width/2+h*(p[j].x+w*(dx*u+up*dy*(offset+v))))
        const row=Math.floor(h*(.5-p[j].y-w*(dy*u-up*dx*(offset+v))))
        if(col<0||row<0||col>=photo.width||row>=h)continue
        const k=4*(row*photo.width+(photo.reverse?photo.width-1-col:col))
        const rgb=photo.data.subarray(k,k+3)
        if(Math.min(...rgb)<8||Math.max(...rgb)>248)continue
        values.push(toLab(rgb)[1])
      }
      if(values.length<20)return null
      const a=median(values)
      return median(values.map(v=>Math.abs(v-a)))<=6?a:null
    }
    const rim=strip(.05),under=strip(.18)
    const nearest=upper.reduce((a,b)=>Math.abs(x(a)-x(c))<Math.abs(x(b)-x(c))?a:b)
    const rollX=p[263].x-p[33].x,rollY=p[263].y-p[33].y
    const tilt=Math.atan2((face.retry?-1:1)*(rollY*dx-rollX*dy),sign*(rollX*dx+rollY*dy))
    out.push({gaps,gaze:[x(c),y(c)],tilt,
      clearance:y(nearest)-y(c)-radius,under,rim:rim==null||under==null?null:rim-under})
  }
  return face.retry?out.reverse():out
}

// Historical exp4 subgroup statistic only. No shape adjustment.
export function needsShape(photo,read,smile){
  return !!(photo&&read&&smile>=.4&&mean(photo.map(e=>e.gaps[2]))<.33&&
    photo.some((p,i)=>mean(read[i].gaps)-mean(p.gaps)>.01||read[i].clearance>Math.max(.01,p.clearance+.01)))
}
export function betterTint(photo,base,next){
  if(!photo||!base||!next)return false
  const error=(p,r)=>Math.abs(p.rim-r.rim)
  return photo.every((p,i)=>[p,base[i],next[i]].every(e=>Number.isFinite(e.rim)&&Number.isFinite(e.under))&&
    error(p,next[i])<=error(p,base[i])+.25&&
    Math.abs(p.under-next[i].under)<=Math.abs(p.under-base[i].under)+1)&&
    mean(photo.map((p,i)=>error(p,base[i])-error(p,next[i])))>.5
}

export function rimError(photo,eyes){
  return photo?.length===2&&eyes?.length===2&&[...photo,...eyes].every(e=>Number.isFinite(e?.rim)&&Number.isFinite(e?.under))
    ?mean(photo.map((p,i)=>Math.abs(p.rim-eyes[i].rim))):null
}

export function chooseTint(photo,reads){
  const base=reads[0]
  let best=0,error=rimError(photo,base)
  if(error==null)return 0
  for(let i=1;i<reads.length;i++){
    const loss=rimError(photo,reads[i])
    if(loss!=null&&loss<error&&betterTint(photo,base,reads[i])){
      best=i
      error=loss
    }
  }
  return best
}

async function digest(bytes){
  const result=await crypto.subtle.digest('SHA-256',bytes)
  return Array.from(new Uint8Array(result),b=>b.toString(16).padStart(2,'0')).join('')
}

export async function meshDigest(model,figure){
  const arrays=[model.positions,model.joints,model.head.anchor,model.head.teeth,
    model.head.eyeLeft,model.head.eyeRight,figure.mesh.geometry.attributes.position.array]
  const data=new Uint8Array(arrays.reduce((n,a)=>n+a.byteLength,0))
  let offset=0
  for(const a of arrays){
    data.set(new Uint8Array(a.buffer,a.byteOffset,a.byteLength),offset)
    offset+=a.byteLength
  }
  return digest(data)
}

// Four draws in either arm, including duplicates. Only the first render
// supplies the sampling landmarks. All later frames use unmirrored pixels.
export async function terminalTint({mode,face,camera,state,draw,mesh,controls,detect}){
  const started=performance.now()
  const original=state.look.skinLidRed??0
  const before=await controls(state)
  const current=await mesh()
  const photo=eyeProfile(face)
  const values=[original,Math.round(original/2),0]
  const trials=[]
  let reference,baseline
  const frame=async value=>{
    const canvas=draw({...state.look,skinLidRed:value})
    const hash=await mesh()
    if(hash!==current)throw Error('Lid tint moved fitted geometry')
    return canvas
  }
  for(const value of values){
    const canvas=await frame(value)
    if(!trials.length){
      baseline=canvas.toDataURL('image/png')
      reference=await detect(canvas,true)
    }
    const {width,height}=canvas
    const data=canvas.getContext('2d').getImageData(0,0,width,height).data
    const eyes=eyeProfile({...reference,photo:{data,width,height}})
    trials.push({value,eyes,error:rimError(photo,eyes)})
  }
  const allowed=Math.abs(camera?.yaw??0)<=15&&Math.abs(camera?.pitch??0)<=15
  const winner=allowed?chooseTint(photo,trials.map(t=>t.eyes)):0
  const index=mode==='select'?winner:0
  const selected=trials[index].value
  await frame(selected)
  if(JSON.stringify(before)!==JSON.stringify(await controls(state)))throw Error('Lid tint mutated controls')
  return {baseline,record:{mode,photo,trials,winner,index,selected,mesh:current,controls:before,
    shapeCohort:needsShape(photo,trials[0].eyes,state.head.expression?.smile??0),
    ms:Math.round(performance.now()-started)}}
}
