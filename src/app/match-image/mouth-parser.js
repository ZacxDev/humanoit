// Face parsing for the mouth: EasyPortrait Fast-SCNN (hukenovs/easyportrait,
// EasyPortrait licence; public/licenses/EasyPortrait.txt), run in plain JS on
// the CPU from the flat weights the 'mouthParser' package converts
// (services/mouth-parser-convert.mjs, BatchNorm folded). Classes:
// 0 background, 1 skin, 2/3 brows, 4/5 eyes, 6 lips, 7 teeth. The network is
// mmseg 0.30's FastSCNN + DepthwiseSeparableFCNHead: depthwise convolutions
// without an activation, everything else ReLU, bilinear resampling with
// align_corners false. Pure.

export function readMouthParser(bytes){
  const u8=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes)
  if(u8[0]!==72||u8[1]!==77||u8[2]!==80||u8[3]!==82)throw Error('Not a mouth parser file.')
  const n=new DataView(u8.buffer,u8.byteOffset).getUint32(4,true)
  const header=JSON.parse(new TextDecoder().decode(u8.subarray(8,8+n)))
  const start=u8.byteOffset+8+n
  const data=new Float32Array(u8.buffer.slice(start,start+(u8.byteLength-8-n)))
  const layers={}
  for(const [name,{shape,offset,bias}] of Object.entries(header.layers))
    layers[name]={shape,w:data.subarray(offset,offset+shape.reduce((a,b)=>a*b,1)),b:data.subarray(bias,bias+shape[0])}
  return {...header,layers}
}

// A feature map: {c, h, w, d: Float32Array(c*h*w)}.
export function conv(x,{shape:[o,ci,k],w,b},{stride=1,pad=0,relu=true}={}){
  const groups=x.c/ci,og=o/groups
  const h=Math.floor((x.h+2*pad-k)/stride)+1,wd=Math.floor((x.w+2*pad-k)/stride)+1
  const out=new Float32Array(o*h*wd)
  for(let oc=0;oc<o;oc++){
    const g=Math.floor(oc/og),plane=oc*h*wd
    out.fill(b[oc],plane,plane+h*wd)
    for(let ic=0;ic<ci;ic++){
      const src=(g*ci+ic)*x.h*x.w
      for(let ky=0;ky<k;ky++)for(let kx=0;kx<k;kx++){
        const wt=w[((oc*ci+ic)*k+ky)*k+kx]
        if(wt===0)continue
        for(let yy=0;yy<h;yy++){
          const sy=yy*stride-pad+ky
          if(sy<0||sy>=x.h)continue
          const row=src+sy*x.w,orow=plane+yy*wd
          for(let xx=0;xx<wd;xx++){
            const sx=xx*stride-pad+kx
            if(sx>=0&&sx<x.w)out[orow+xx]+=wt*x.d[row+sx]
          }
        }
      }
    }
  }
  if(relu)for(let i=0;i<out.length;i++)if(out[i]<0)out[i]=0
  return {c:o,h,w:wd,d:out}
}

// Bilinear resize, align_corners false (PyTorch F.interpolate).
export function resize(x,h,w){
  if(x.h===h&&x.w===w)return x
  const out=new Float32Array(x.c*h*w),sy=x.h/h,sx=x.w/w
  for(let y=0;y<h;y++){
    const fy=Math.max(0,(y+.5)*sy-.5),y0=Math.min(x.h-1,Math.floor(fy)),y1=Math.min(x.h-1,y0+1),ay=fy-y0
    for(let xx=0;xx<w;xx++){
      const fx=Math.max(0,(xx+.5)*sx-.5),x0=Math.min(x.w-1,Math.floor(fx)),x1=Math.min(x.w-1,x0+1),ax=fx-x0
      for(let c=0;c<x.c;c++){
        const p=c*x.h*x.w,d=x.d
        out[(c*h+y)*w+xx]=(1-ay)*((1-ax)*d[p+y0*x.w+x0]+ax*d[p+y0*x.w+x1])+ay*((1-ax)*d[p+y1*x.w+x0]+ax*d[p+y1*x.w+x1])
      }
    }
  }
  return {c:x.c,h,w,d:out}
}

// Adaptive average pooling to s x s (PyTorch bin edges: floor/ceil).
export function pool(x,s){
  const out=new Float32Array(x.c*s*s)
  for(let c=0;c<x.c;c++)for(let i=0;i<s;i++)for(let j=0;j<s;j++){
    const y0=Math.floor(i*x.h/s),y1=Math.ceil((i+1)*x.h/s),x0=Math.floor(j*x.w/s),x1=Math.ceil((j+1)*x.w/s)
    let sum=0
    for(let y=y0;y<y1;y++)for(let xx=x0;xx<x1;xx++)sum+=x.d[(c*x.h+y)*x.w+xx]
    out[(c*s+i)*s+j]=sum/((y1-y0)*(x1-x0))
  }
  return {c:x.c,h:s,w:s,d:out}
}
const add=(a,b,relu)=>{const d=new Float32Array(a.d.length);for(let i=0;i<d.length;i++){const v=a.d[i]+b.d[i];d[i]=relu&&v<0?0:v}return {...a,d}}
const cat=xs=>{const d=new Float32Array(xs.reduce((n,x)=>n+x.d.length,0));let o=0;for(const x of xs){d.set(x.d,o);o+=x.d.length}return {c:xs.reduce((n,x)=>n+x.c,0),h:xs[0].h,w:xs[0].w,d}}

// Class scores of an RGB(A) image already at model.size x model.size.
export function parseFace(model,rgba){
  const L=model.layers,n=model.size
  const x={c:3,h:n,w:n,d:new Float32Array(3*n*n)}
  for(let i=0;i<n*n;i++)for(let c=0;c<3;c++)x.d[c*n*n+i]=(rgba[4*i+c]-model.mean[c])/model.std[c]
  const dw=(t,name,stride=1)=>conv(t,L[name],{stride,pad:1,relu:false})
  const ds=(t,name,stride=1)=>conv(dw(t,name+'.depthwise_conv',stride),L[name+'.pointwise_conv'])
  const ltd='backbone.learning_to_downsample.'
  const hi=ds(ds(conv(x,L[ltd+'conv'],{stride:2,pad:1}),ltd+'dsconv1',2),ltd+'dsconv2',2)
  const gfe='backbone.global_feature_extractor.'
  let lo=hi
  for(const [name,stride] of [['bottleneck1',2],['bottleneck2',2],['bottleneck3',1]])for(let j=0;j<3;j++){
    const p=gfe+name+'.'+j+'.conv.',s=j?1:stride
    const e=conv(lo,L[p+'0'])
    const y=conv(conv(e,L[p+'1'],{stride:s,pad:1}),L[p+'2'],{relu:false})
    lo=s===1&&lo.c===y.c?add(lo,y):y
  }
  const ppm=[1,2,3,6].map((s,i)=>resize(conv(pool(lo,s),L[gfe+'ppm.'+i+'.1']),lo.h,lo.w))
  lo=conv(cat([lo,...ppm]),L[gfe+'out'],{pad:1})
  const ff='backbone.feature_fusion.'
  const low=conv(conv(resize(lo,hi.h,hi.w),L[ff+'dwconv'],{pad:1}),L[ff+'conv_lower_res'],{relu:false})
  const fused=add(conv(hi,L[ff+'conv_higher_res'],{relu:false}),low,true)
  const head=ds(ds(fused,'decode_head.convs.0'),'decode_head.convs.1')
  return resize(conv(head,L['decode_head.conv_seg'],{relu:false}),n,n)
}

export function argmax(scores){
  const {c,h,w,d}=scores,out=new Uint8Array(h*w)
  for(let i=0;i<h*w;i++){let best=0;for(let k=1;k<c;k++)if(d[k*h*w+i]>d[best*h*w+i])best=k;out[i]=best}
  return out
}
