// Round-11 rig check: front probe renders of candidate mouth recipes on the 7 characters, runtime mouth crops.
// arg: {variants:{name:{expression,raw,look}}, out:dir}. Returns crop PNGs (central 96 px of the 120/2.0 crop, x2) and gaps.
const c=window.humanoit
if(typeof c.body.head?.enableCreator==="function")await c.body.head.enableCreator()
c.stage.renderer.setAnimationLoop(null)
const [{frontProbe},{faceSettings},{cameraDefaults},{mouthCrop}]=await Promise.all([import('/src/app/auto-align/fit-iris.js'),
  import('/src/head/catalog.js'),import('/src/app/reference-data.js'),import('/src/app/match-image/mouth-classifier.js')])
const base=c.snapshot(),camera={...cameraDefaults,pivot:0},out={},images={}
c.stage.renderer.setClearColor('rgb(120,130,140)',1)
for(const id of [null,'lena','orion','mira','kai','noa','ari']){
  const s=structuredClone(base)
  if(id)s.head={...s.head,...faceSettings(id,s.head)}
  for(const [name,v] of Object.entries(arg.variants)){
    const st={...s,head:{...s.head,expression:{...v.expression},rawExpression:{...(v.raw??{})}},look:{...s.look,...(v.look??{})}}
    const probe=frontProbe(c,st,camera)
    try{
      c.stage.light.setMood(st.look.light,st.look)
      const r=await probe.read(probe.model)
      const key=(id??'default')+'~'+name
      if(!r||r.error||!r.points){out[key]={error:r?.error??'no read'};continue}
      const P=r.points,d=(a,b)=>Math.hypot(P[a].x-P[b].x,P[a].y-P[b].y)
      out[key]={gap:+(d(13,14)/d(61,291)).toFixed(4)}
      const crop=mouthCrop(r.photo,r.points,{size:192,field:1.6}),n=192*192
      const cv=Object.assign(document.createElement('canvas'),{width:192,height:192}),g=cv.getContext('2d'),im=g.createImageData(192,192)
      for(let p=0;p<n;p++){for(let k=0;k<3;k++)im.data[4*p+k]=Math.round(255*crop[k*n+p]);im.data[4*p+3]=255}
      g.putImageData(im,0,0)
      images[arg.out+'/'+key+'.png']=cv.toDataURL('image/png')
    }finally{probe.dispose()}
  }
}
return {out,images}
