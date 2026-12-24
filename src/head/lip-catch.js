import {Vector3} from 'three'
import {HEAD,LEFT} from './archive.js'
import {jawMatrix} from './dental-frame.js'
import {buildDentition} from './dentition.js'

const smooth=x=>x<=0?0:x>=1?1:x*x*(3-2*x)

// Millimetres in the upper jaw frame. Displace the rim under the edge,
// then give the adjacent pad a broader outward lobe.
export function catchOffset(x,y,z,weight){
  const w=weight*smooth((14-Math.abs(x))/12)
  if(!w)return [0,0]
  const tuck=w*smooth((y+3)/6)
  const pad=w*Math.exp(-(((y+3)/3)**2))
  return [Math.min(0,-y-.25)*tuck*.72,3*pad*(1-tuck)-Math.max(0,z+.25)*tuck*.75]
}

export function lipCatch(p,anchor,frame,settings){
  const side=settings.lipCatch
  if(!frame||(side!=='L'&&side!=='R')||!settings.rawExpression?.['mouthLowerLipBite'+side])return p
  const sign=side==='L'?1:-1
  const jaw=jawMatrix(frame,p.subarray(HEAD*3,LEFT*3)),local=jaw.clone().invert()
  const {positions,crowns}=buildDentition(settings.teeth)
  const edge=new Vector3(),v=new Vector3()
  // Average the cutting edge of the ipsilateral central incisor.
  const {start,end}=crowns[sign===1?7:6]
  let low=Infinity,n=0
  for(let i=start;i<end;i++)low=Math.min(low,positions[3*i+1])
  for(let i=start;i<end;i++)if(positions[3*i+1]<=low+.0004){
    edge.add(v.fromArray(positions,3*i))
    n++
  }
  edge.multiplyScalar(1/n)
  edge.x+=sign*.003
  for(let i=0;i<3*HEAD;i+=3){
    const x=sign*anchor[i]*1000,y=anchor[i+1]*1000,z=anchor[i+2]*1000
    if(x<=0||x>=22||y<1517||y>1537||z<=111)continue
    const w=smooth(x/5)*smooth((22-x)/7)*smooth((z-111)/10)*
      smooth((1536.45-.04*x-y)/3)*smooth((y-1517)/7)
    if(!w)continue
    v.fromArray(p,i).applyMatrix4(local)
    const [dy,dz]=catchOffset((v.x-edge.x)*1000,(v.y-edge.y)*1000,(v.z-edge.z)*1000,w)
    if(!dy&&!dz)continue
    v.y+=dy*.001
    v.z+=dz*.001
    v.applyMatrix4(jaw).toArray(p,i)
  }
  return p
}
