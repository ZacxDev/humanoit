// Synthetic face photos for the freckle measure: flat skin, two dark irises
// (sharp eye edges), landmarks for the pupils, cheeks and nose, and a choice
// of marks painted on the cheeks and nose. All numbers are synthetic.
export const SIZE=400
const lcg=seed=>()=>(seed=(seed*1664525+1013904223)>>>0)/2**32

export function scene({
  pupils=150,marks='freckles',depth=.06,tint=[.6,.9,1.3],sigma=1.8,spacing=16,
  noise=2,texture=0,blur=0,crack=0,crackLen=0,seed=7,only=null
}={}){
  const W=SIZE,H=SIZE,cx=W/2,eyeV=150,half=pupils/2
  const toPoint=(u,v)=>({x:(u+.5)/W-.5,y:.5-(v+.5)/H,confidence:1})
  const at={468:[cx-half,eyeV],473:[cx+half,eyeV],
    50:[cx-.65*pupils,eyeV+.62*pupils],280:[cx+.65*pupils,eyeV+.62*pupils],
    6:[cx,eyeV],197:[cx,eyeV+.2*pupils],195:[cx,eyeV+.4*pupils],5:[cx,eyeV+.55*pupils]}
  const points=Array.from({length:478},(_,i)=>at[i]?toPoint(...at[i]):{x:0,y:0,confidence:1})
  const rnd=lcg(seed)
  const skin=[200,150,125]
  const dark=new Float32Array(W*H)
  const add=(u0,v0,s,d,stretch=1)=>{
    const r=Math.ceil(4*s*stretch)
    for(let v=Math.floor(v0-r);v<=v0+r;v++)for(let u=Math.floor(u0-r);u<=u0+r;u++){
      if(u<0||v<0||u>=W||v>=H)continue
      dark[v*W+u]+=d*Math.exp(-(((u-u0)/stretch)**2+(v-v0)**2)/(2*s*s))
    }
  }
  // only: 'left' paints the image-left cheek (landmark 50) and nothing else.
  const inZone=(u,v)=>(only==='left'?[[at[50],.3]]:[[at[50],.3],[at[280],.3],[at[6],.09],[at[197],.09],[at[195],.09],[at[5],.09]])
    .some(([[a,b],r])=>Math.hypot(u-a,v-b)<r*pupils*.85)
  if(marks==='freckles'||marks==='dashes')
    for(let v=0;v<H;v+=spacing)for(let u=0;u<W;u+=spacing){
      const a=u+(rnd()-.5)*spacing*.3,b=v+(rnd()-.5)*spacing*.3
      if(inZone(a,b))add(a,b,sigma,depth*(.8+.4*rnd()),marks==='dashes'?3.5:1)
    }
  // Crack network: long thin lines at random angles across the face.
  for(let k=0;k<crack;k++){
    const u0=rnd()*W,v0=H*.3+rnd()*H*.5,t=rnd()*Math.PI,len=crackLen||40+rnd()*80
    for(let s=-len/2;s<=len/2;s+=.5){
      const u=Math.round(u0+s*Math.cos(t)),v=Math.round(v0+s*Math.sin(t))
      if(u>=0&&v>=0&&u<W&&v<H)dark[v*W+u]=Math.max(dark[v*W+u],depth)
    }
  }
  const data=new Uint8ClampedArray(W*H*4)
  for(let v=0;v<H;v++)for(let u=0;u<W;u++){
    const i=v*W+u
    let c=skin.map((x,k)=>x*Math.exp(-dark[i]*tint[k]))
    if(texture)c=c.map(x=>x*Math.exp(texture*(rnd()-.5)))
    for(const id of [468,473])if(Math.hypot(u-at[id][0],v-at[id][1])<.11*pupils)c=[40,30,25]
    data.set([...c.map(x=>x+noise*(rnd()-.5)*2),255],4*i)
  }
  let pixels={width:W,height:H,data}
  for(let k=0;k<blur;k++)pixels=boxBlur(pixels)
  return {pixels,points}
}

function boxBlur({width:W,height:H,data}){
  const out=new Uint8ClampedArray(data.length)
  for(let v=0;v<H;v++)for(let u=0;u<W;u++)for(let k=0;k<4;k++){
    let s=0,n=0
    for(let j=-1;j<=1;j++)for(let i=-1;i<=1;i++){
      const a=u+i,b=v+j
      if(a<0||b<0||a>=W||b>=H)continue
      s+=data[4*(b*W+a)+k];n++
    }
    out[4*(v*W+u)+k]=k===3?255:s/n
  }
  return {width:W,height:H,data:out}
}
