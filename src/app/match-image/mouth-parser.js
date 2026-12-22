// Face parsing for the mouth: EasyPortrait BiSeNetV2 (hukenovs/easyportrait,
// EasyPortrait licence; public/licenses/EasyPortrait.txt), run in plain JS on
// the CPU from the flat weights the 'mouthParser' package converts
// (services/mouth-parser-convert.mjs, BatchNorm folded). Classes:
// 0 background, 1 skin, 2/3 brows, 4/5 eyes, 6 lips, 7 teeth. The network is
// mmseg 0.30's BiSeNetV2 + FCNHead (detail branch, semantic branch with
// gather-and-expansion layers and a context block, bilateral guided
// aggregation), bilinear resampling with align_corners false. Pure.

export const ARCH='bisenetv2'
export function readMouthParser(bytes){
  const u8=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes)
  if(u8[0]!==72||u8[1]!==77||u8[2]!==80||u8[3]!==82)throw Error('Not a mouth parser file.')
  const n=new DataView(u8.buffer,u8.byteOffset).getUint32(4,true)
  const header=JSON.parse(new TextDecoder().decode(u8.subarray(8,8+n)))
  if(header.arch!==ARCH)throw Error('Mouth parser file is for another network; reinstall the package.')
  const start=u8.byteOffset+8+n
  const data=new Float32Array(u8.buffer.slice(start,start+(u8.byteLength-8-n)))
  const layers={}
  for(const [name,{shape,offset,bias}] of Object.entries(header.layers))
    layers[name]={shape,w:data.subarray(offset,offset+shape.reduce((a,b)=>a*b,1)),b:data.subarray(bias,bias+shape[0])}
  return {...header,layers}
}

// A feature map: {c, h, w, d: Float32Array(c*h*w)}.
export function conv(x,layer,{stride=1,pad=0,relu=true}={}){
  const {shape:[o,ci,k],w,b}=layer
  if(x.c===ci)return dense(x,layer,stride,pad,relu)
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

// Ungrouped convolution, eight output channels per pass over the input (the
// same sums as the grouped loop above, in the same order per output).
function dense(x,{shape:[o,ci,k],w,b},stride,pad,relu){
  const h=Math.floor((x.h+2*pad-k)/stride)+1,wd=Math.floor((x.w+2*pad-k)/stride)+1,n=h*wd
  const out=new Float32Array(o*n),src=x.d,kk=k*k,ws=new Float32Array(8)
  for(let oc=0;oc<o;oc+=8){
    const nb=Math.min(8,o-oc)
    for(let j=0;j<nb;j++)out.fill(b[oc+j],(oc+j)*n,(oc+j+1)*n)
    // Channels past o write into a scratch plane.
    const planes=Array.from({length:8},(_,j)=>j<nb?out.subarray((oc+j)*n,(oc+j+1)*n):new Float32Array(n))
    const [q0,q1,q2,q3,q4,q5,q6,q7]=planes
    for(let ic=0;ic<ci;ic++){
      const plane=ic*x.h*x.w
      for(let ky=0;ky<k;ky++)for(let kx=0;kx<k;kx++){
        for(let j=0;j<8;j++)ws[j]=j<nb?w[((oc+j)*ci+ic)*kk+ky*k+kx]:0
        const w0=ws[0],w1=ws[1],w2=ws[2],w3=ws[3],w4=ws[4],w5=ws[5],w6=ws[6],w7=ws[7]
        // Output columns whose source column lies inside the input.
        const x0=Math.max(0,Math.ceil((pad-kx)/stride)),x1=Math.min(wd,Math.floor((x.w-1+pad-kx)/stride)+1)
        for(let yy=0;yy<h;yy++){
          const sy=yy*stride-pad+ky
          if(sy<0||sy>=x.h)continue
          const row=plane+sy*x.w-pad+kx,orow=yy*wd
          for(let xx=x0;xx<x1;xx++){
            const v=src[row+xx*stride],q=orow+xx
            q0[q]+=w0*v;q1[q]+=w1*v;q2[q]+=w2*v;q3[q]+=w3*v;q4[q]+=w4*v;q5[q]+=w5*v;q6[q]+=w6*v;q7[q]+=w7*v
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

// 3 x 3, stride 2, padding 1 pooling (PyTorch: max pads with -inf, average
// counts the padding).
export function pool3(x,max){
  const h=Math.floor((x.h-1)/2)+1,w=Math.floor((x.w-1)/2)+1,out=new Float32Array(x.c*h*w)
  for(let c=0;c<x.c;c++)for(let i=0;i<h;i++)for(let j=0;j<w;j++){
    let v=max?-Infinity:0
    for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
      const y=2*i+dy,xx=2*j+dx
      if(y<0||y>=x.h||xx<0||xx>=x.w)continue
      const s=x.d[(c*x.h+y)*x.w+xx]
      v=max?Math.max(v,s):v+s
    }
    out[(c*h+i)*w+j]=max?v:v/9
  }
  return {c:x.c,h,w,d:out}
}
// a * sigmoid(b), elementwise; plus a per-channel (1 x 1) map broadcast.
const gate=(a,b)=>{const d=new Float32Array(a.d.length);for(let i=0;i<d.length;i++)d[i]=a.d[i]/(1+Math.exp(-b.d[i]));return {...a,d}}
const addChannel=(a,v)=>{const d=new Float32Array(a.d.length),n=a.h*a.w;for(let i=0;i<d.length;i++)d[i]=a.d[i]+v.d[Math.floor(i/n)];return {...a,d}}

// Class scores of an RGB(A) image already at model.size x model.size.
export function parseFace(model,rgba){
  const L=model.layers,n=model.size
  const x={c:3,h:n,w:n,d:new Float32Array(3*n*n)}
  for(let i=0;i<n*n;i++)for(let c=0;c<3;c++)x.d[c*n*n+i]=(rgba[4*i+c]-model.mean[c])/model.std[c]
  // ConvModule: 'same' padding, ReLU unless relu:false.
  const cm=(t,name,o={})=>{const l=L[name];if(!l)throw Error('Mouth parser layer missing: '+name);return conv(t,l,{pad:l.shape[2]>>1,...o})}
  const sep=(t,name,stride=1)=>cm(cm(t,name+'.depthwise_conv',{stride,relu:false}),name+'.pointwise_conv',{relu:false})
  // Detail branch: three stages, each opening with a stride-2 convolution.
  const D='backbone.detail.detail_branch.'
  let d=x
  for(const [stage,count] of [[0,2],[1,3],[2,3]])for(let j=0;j<count;j++)d=cm(d,D+stage+'.'+j,{stride:j?1:2})
  // Semantic branch: stem, gather-and-expansion layers, context embedding.
  const S='backbone.semantic.'
  let s=cm(x,S+'stage1.conv_first',{stride:2})
  s=cm(cat([cm(cm(s,S+'stage1.convs.0'),S+'stage1.convs.1',{stride:2}),pool3(s,true)]),S+'stage1.fuse_last')
  const ge=(t,p,stride)=>{
    let y=cm(t,p+'conv1')
    y=stride===1?cm(y,p+'dwconv.0'):cm(cm(y,p+'dwconv.0',{stride,relu:false}),p+'dwconv.1')
    y=cm(y,p+'conv2.0',{relu:false})
    return add(y,stride===1?t:sep(t,p+'shortcut.0',stride),true)
  }
  for(const [stage,count] of [[2,2],[3,2],[4,4]])for(let j=0;j<count;j++)s=ge(s,S+'stage'+stage+'.'+j+'.',j?1:2)
  const C=S+'stage4_CEBlock.'
  // The context block's BatchNorm after the global pool is folded into conv_gap.
  s=cm(addChannel(s,cm(pool(s,1),C+'conv_gap')),C+'conv_last')
  // Bilateral guided aggregation.
  const B='backbone.bga.'
  const detail=sep(d,B+'detail_dwconv.0'),down=pool3(cm(d,B+'detail_down.0',{stride:2,relu:false}),false)
  const f1=gate(detail,resize(cm(s,B+'semantic_conv.0',{relu:false}),detail.h,detail.w))
  const f2=resize(gate(down,sep(s,B+'semantic_dwconv.0')),f1.h,f1.w)
  const head=cm(cm(add(f1,f2),B+'conv'),'decode_head.convs.0')
  return resize(cm(head,'decode_head.conv_seg',{relu:false}),n,n)
}

export function argmax(scores){
  const {c,h,w,d}=scores,out=new Uint8Array(h*w)
  for(let i=0;i<h*w;i++){let best=0;for(let k=1;k<c;k++)if(d[k*h*w+i]>d[best*h*w+i])best=k;out[i]=best}
  return out
}
