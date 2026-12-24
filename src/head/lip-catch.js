import {Vector3,Ray,Triangle,Box3} from 'three'
import {HEAD,LEFT} from './archive.js'
import {posedJaws} from './dental-frame.js'
import {buildDentition} from './dentition.js'

const smooth=x=>x<=0?0:x>=1?1:x*x*(3-2*x)

// Project out along the nearest supporting normal in a tooth cross-section.
// A free tangential component allows the strip to slide below the edge.
export function slide(y,z,planes){
  let best=Infinity,dy=0,dz=0
  for(const [a,b,d] of planes){
    const distance=d-a*y-b*z
    if(distance<=-.15)return [y,z]
    if(distance<best){
      best=distance
      dy=a*(distance+.15)
      dz=b*(distance+.15)
    }
  }
  return [y+dy,z+dz]
}

// Fitted central and lateral crowns in upper-jaw space, at half-mm stations.
function sections(shape,sign){
  const points=[],cache=new Map()
  for(const c of shape.crowns.slice(sign>0?7:5,sign>0?9:7)){
    for(let i=c.start;i<c.end;i++)points.push(new Vector3().fromArray(shape.positions,3*i).multiplyScalar(1000))
  }
  return x=>{
    const station=Math.round(x*2)/2
    if(cache.has(station))return cache.get(station)
    const strip=points.filter(p=>Math.abs(p.x-station)<1)
    const planes=[]
    if(strip.length)for(let i=0;i<=8;i++){
      const a=-Math.sin(i*Math.PI/16),b=Math.cos(i*Math.PI/16)
      let d=-Infinity
      for(const p of strip)d=Math.max(d,a*p.y+b*p.z)
      planes.push([a,b,d])
    }
    cache.set(station,planes)
    return planes
  }
}

const keys=t=>[t.a,t.b,t.c]
function crownTest(shape,jaws,box){
  const bins=new Map(),ray=new Ray(),hit=new Vector3()
  // Millimetre X bins bound the number of crown facets per contact query.
  const bin=x=>Math.floor(x*1000)
  for(const c of shape.crowns){
    const vertices=[]
    for(let i=c.start;i<c.end;i++)
      vertices[i]=new Vector3().fromArray(shape.positions,3*i).applyMatrix4(jaws[+c.lower])
    for(let j=c.first;j<c.last;j+=3){
      const ids=shape.indices
      const t=new Triangle(vertices[ids[j]],vertices[ids[j+1]],vertices[ids[j+2]])
      const bounds=new Box3().setFromPoints(keys(t))
      if(!box.intersectsBox(bounds))continue
      for(let x=bin(bounds.min.x);x<=bin(bounds.max.x);x++){
        if(!bins.has(x))bins.set(x,[])
        bins.get(x).push({t,bounds})
      }
    }
  }
  function crosses(a,b){
    const v=keys(a)
    for(let i=0;i<3;i++){
      const s=v[i],e=v[(i+1)%3]
      ray.origin.copy(s)
      ray.direction.subVectors(e,s).normalize()
      if(ray.intersectTriangle(b.a,b.b,b.c,false,hit)&&s.distanceToSquared(hit)<s.distanceToSquared(e))return true
    }
    return false
  }
  const bounds=new Box3()
  return tri=>{
    bounds.setFromPoints(keys(tri))
    for(let x=bin(bounds.min.x);x<=bin(bounds.max.x);x++){
      for(const f of bins.get(x)??[]){
        if(bounds.intersectsBox(f.bounds)&&(crosses(tri,f.t)||crosses(f.t,tri)))return true
      }
    }
    return false
  }
}

// Six times oriented volume relative to a point near the patch.
function volume(faces,origin){
  const a=new Vector3(),b=new Vector3(),c=new Vector3()
  let sum=0
  for(const {t} of faces){
    sum+=a.subVectors(t.a,origin).dot(b.subVectors(t.b,origin).cross(c.subVectors(t.c,origin)))
  }
  return sum
}

// Screened graph Laplacian on displacement, with zero displacement
// outside the strip. Rejected faces add local springs to the starting pose.
export function relax(rows,weight){
  const field=new Float64Array(rows.length)
  for(let pass=0;pass<64;pass++){
    let change=0
    for(let i=0;i<rows.length;i++){
      const {links,target,pin}=rows[i]
      let sum=0
      for(const j of links)if(j>=0)sum+=field[j]
      const value=(target+weight*sum)/(1+weight*links.length+pin)
      change=Math.max(change,Math.abs(value-field[i]))
      field[i]=value
    }
    if(change<1e-10)break
  }
  return field
}

function strip(moves,faces){
  const rows=[...moves.values()]
  rows.forEach((m,i)=>{m.index=i;m.pin=0;m.neighbours=new Set()})
  for(const {ids} of faces)for(const i of ids){
    const m=moves.get(i)
    if(m)for(const j of ids)if(i!==j)m.neighbours.add(j)
  }
  for(const m of rows)m.links=Array.from(m.neighbours,j=>moves.get(j)?.index??-1)
  return rows
}

export function lipCatch(p,anchor,mesh,settings,closedFrame){
  const side=settings.lipCatch
  if(!mesh||(side!=='L'&&side!=='R')||!settings.rawExpression?.['mouthLowerLipBite'+side])return p
  const sign=side==='L'?1:-1
  const shape=buildDentition(settings.teeth)
  const jaws=posedJaws({layout:mesh,dentition:{closedFrame}},p.subarray(HEAD*3,LEFT*3),shape)
  const jaw=jaws[0],local=jaw.clone().invert(),section=sections(shape,sign)
  const moves=new Map(),verts=new Map()
  function vertex(i){
    if(!verts.has(i))verts.set(i,new Vector3().fromArray(p,3*i))
    return verts.get(i)
  }
  for(let i=0;i<HEAD;i++){
    const x=sign*anchor[3*i]*1000,y=anchor[3*i+1]*1000,z=anchor[3*i+2]*1000
    if(x<=0||x>=22||y<1517||y>1537||z<=109)continue
    const fade=smooth(x/5)*smooth((22-x)/7)*smooth((z-109)/9)*
      smooth((1536.45-.04*x-y)/2)*smooth((y-1517)/7)
    if(!fade)continue
    const v=vertex(i),q=v.clone().applyMatrix4(local).multiplyScalar(1000)
    const planes=section(q.x)
    if(!planes.length)continue
    const edge=-planes[8][2],h=q.y-edge
    const [sy,sz]=slide(q.y,q.z,planes)
    const weight=smooth((12-Math.abs(q.x*sign-8))/9)
    const tuck=weight*smooth((h+3)/6)
    const [ty,tz]=slide(sy-tuck*Math.max(0,h+.5),sz-2.8*tuck,planes)
    const delta=new Vector3(q.x,ty,tz).multiplyScalar(.001).applyMatrix4(jaw).sub(v)
    const pad=weight*Math.exp(-(((h+3)/3)**2))*smooth((z-115)/8)
    moves.set(i,{v,base:v.clone(),delta,pad,fade})
  }
  if(!moves.size)return p
  const faces=[],idx=mesh.triangles,box=new Box3()
  for(let j=0;j<idx.length;j+=3){
    if(!moves.has(idx[j])&&!moves.has(idx[j+1])&&!moves.has(idx[j+2]))continue
    const ids=[idx[j],idx[j+1],idx[j+2]]
    const t=new Triangle(...ids.map(vertex))
    for(const v of keys(t))box.expandByPoint(v)
    faces.push({t,ids,normal:t.getNormal(new Vector3())})
  }
  const intersects=crownTest(shape,jaws,box.expandByScalar(.01))
  for(const face of faces)face.hit=intersects(face.t)
  const origin=box.getCenter(new Vector3()),initial=volume(faces,origin)
  const rows=strip(moves,faces),normal=new Vector3()
  function solve(target){
    for(const m of rows)m.target=target(m)*m.fade
    return relax(rows,1)
  }
  function safe(){
    for(const {v} of rows)v.set(Math.fround(v.x),Math.fround(v.y),Math.fround(v.z))
    const rejected=new Set()
    for(const f of faces){
      if(f.normal.dot(f.t.getNormal(normal))<=0||(!f.hit&&intersects(f.t)))
        for(const i of f.ids)if(moves.has(i))rejected.add(moves.get(i))
    }
    for(const m of rejected)m.pin=m.pin>=1024?Infinity:Math.max(8,m.pin*8)
    return !rejected.size
  }

  // Resolve contact first. No outward pad contributes to this safety check.
  for(let step=0;step<24;step++){
    for(const axis of ['x','y','z']){
      const field=solve(m=>m.delta[axis])
      for(const m of rows)m.v[axis]=m.base[axis]+field[m.index]
    }
    if(safe())break
    if(step===23)return p
  }
  // Freeze the accepted contact patch. A second field distributes its
  // displaced volume along the jaw's forward axis. Oriented volume is
  // affine in the amplitude because all pad offsets are parallel.
  const compressed=volume(faces,origin)
  const forward=new Vector3(0,0,1).transformDirection(jaw)
  for(const m of rows){
    m.contact=m.v.clone()
    m.pin=0
  }
  for(let step=0;step<24;step++){
    const field=solve(m=>m.pad)
    function place(amplitude){
      for(const m of rows)m.v.copy(m.contact).addScaledVector(forward,amplitude*field[m.index])
    }
    place(.001)
    const gain=volume(faces,origin)-compressed
    if(Math.abs(gain)<1e-14)return p
    const height=.001*(initial-compressed)/gain
    if(!(height>0&&height<.01))return p
    place(height)
    if(safe()){
      for(const [i,m] of moves)m.v.toArray(p,i*3)
      return p
    }
  }
  return p
}
