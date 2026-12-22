import {hosiery} from './hosiery.mjs'
import * as T from 'three'
import {dressForm} from './form.mjs'
import {createGarmentMaterial} from '../../src/clothing/shader.js'
import {cutPanels} from '../../src/clothing/stretch-fit.js'
import {addGarmentPreset,makeLook} from '../../src/clothing/atelier.js'
import {nightLooks,nightPresets} from '../../src/content/night.js'
import {softboxRadius} from '../../src/studio/softbox.js'
const {body,frame}=dressForm()
const {sin,cos,abs,max,min,PI}=Math
const rad=PI/180
const smooth=(x,a,b)=>{const t=min(1,max(0,(x-a)/(b-a)));return t*t*(3-2*t)}
const renderer=new T.WebGLRenderer({antialias:true,alpha:true,preserveDrawingBuffer:true})
renderer.setClearColor(0x000000,0)
renderer.shadowMap.enabled=true
renderer.shadowMap.type=T.PCFSoftShadowMap

function lightRoom(dark=false){
  const room=new T.Scene(),panel=new T.PlaneGeometry()
  room.background=new T.Color().setScalar(dark?.008:.06)
  function strip(x,y,z,width,height,intensity){
    const p=new T.Mesh(panel,new T.MeshBasicMaterial({color:new T.Color().setScalar(intensity)}))
    p.position.set(x,y,z);p.scale.set(width,height,1);p.lookAt(0,0,0)
    room.add(p)
  }
  strip(-3,2,1,2.1,4,2.3)
  strip(3,1,0,1,3.8,1.8)
  strip(.9,3,-2,5,1.5,2)
  strip(0,-2,0,5,5,dark?.04:.25)
  if(dark)strip(-1.6,.2,2,.48,4,.002)
  const bake=new T.PMREMGenerator(renderer)
  const texture=bake.fromScene(room,.02,.1,12).texture
  bake.dispose()
  return texture
}
const studio=lightRoom(),silver=lightRoom(true)
const shoes=['highTops','boots','buckles','strider']
const sleeves=['motoJacket','knitCrew','checkShirt','hoodie','longTee','meshTop','tourTee','laceTie']
function pose(type,p,look){
  const sleeve=sleeves.includes(type),shoe=shoes.includes(type)
  if(!sleeve&&(!shoe||look))return
  for(let i=0;i<p.length;i+=3){
    const side=p[i]<0?-1:1,x=abs(p[i]),y=p[i+1],z=p[i+2]
    if(shoe){p[i+2]+=side*.039;p[i]-=side*.012;continue}
    // Bend along a circular shoulder line, then hang from the tangent.
    // Keep the top line on the shoulder and the cross-section in the cuff.
    const moto=type==='motoJacket',shirt=type==='checkShirt',wide=type==='knitCrew'||shirt
    const fine=['meshTop','longTee','laceTie'].includes(type)
    const start=moto?.149:shirt?.151:wide?.112:fine?.094:.091,turn=moto?.127:shirt?.161:wide?.155:fine?.127:.134
    const angle=(type==='tourTee'?62:moto?76:shirt?75:wide?81:fine?76:82)*rad
    const t=min(1,max(0,(x-start)/turn)),a=t*angle
    // Ease the sleeve cap over the stand before turning the arm down.
    const ease=(fine?.24:shirt?.12:0)*smooth(x,.12,.215)*(1-smooth(x,.27,.43))
    const r=turn/angle,v=(y-1.308)*(1-ease)
    const reach=max(0,x-start-turn)
    const upper=max(0,min(x,start))+sin(a)*(r+v)+reach*cos(a)
    const down=1.308+cos(a)*(r+v)-r-reach*sin(a)
    const band=moto?smooth(y,1.19,1.28):smooth(y,1.08,1.227)
    const f=smooth(x,start,start+turn)
    const fall=moto?.037:shirt?.032:wide?.012:fine?.025:.016
    p[i]=side*(x+(upper-x+f*fall)*band)
    p[i+1]=y+(down-y)*band-(fine?.023:0)*smooth(x,.062,.29)*band
    p[i+2]=z+band*max(0,x-.452)*(fine?.23:.29)
  }
}
function build(item,look){
  const cut=cutPanels(body,frame,item)
  pose(item.type,cut.positions,look)
  const g=new T.BufferGeometry()
  for(const [name,array,k] of [['position',cut.positions,3],['uv',cut.uv,2],['occlusion',cut.occlusion,1],['strain',new Float32Array(cut.positions.length/3),1]]){
    if(!array.every(Number.isFinite))throw Error('Non-finite '+name)
    g.setAttribute(name,new T.BufferAttribute(array,k))
  }
  g.setIndex(new T.BufferAttribute(cut.indices,1))
  g.computeVertexNormals()
  const materials=cut.groups.map(({name,start,count},i)=>{
    g.addGroup(start,count,i)
    return createGarmentMaterial(item.regions[name].material,{type:item.type,region:name})
  })
  const mesh=new T.Mesh(g,materials)
  mesh.userData.type=item.type
  if(look&&item.type==='glasses')g.translate(0,-.035,.012)
  // Tilt the cap back on its crown to show the front edge of the turn-up.
  if(item.type==='beanie'){
    const lean=look?.18:.28
    g.translate(0,-1.59,0);g.rotateX(lean);g.translate(0,1.59,0)
  }
  mesh.castShadow=mesh.receiveShadow=true
  return mesh
}
function lights(scene,r,id){
  const jewelry=['pendant','lockChain','crossChain'].includes(id)
  const key=new T.DirectionalLight(0xfff8f2,3.6)
  key.position.set(-3.9,3.5,2.4)
  const d=r*.62
  Object.assign(key.shadow.camera,{left:-d,right:d,bottom:-d,top:d,near:.1,far:10})
  key.castShadow=true
  key.shadow.mapSize.set(2048,2048);key.shadow.normalBias=.00125*r;key.shadow.bias=-.000042*r;key.shadow.intensity=.92
  key.shadow.radius=softboxRadius(key.shadow)*.65
  const rim=new T.DirectionalLight(0xe4ecff,2.48)
  rim.position.set(3.2,2.1,-3.5)
  const fill=new T.DirectionalLight(0xfff8ef,.85)
  fill.position.set(2.8,1.4,1.5)
  scene.add(key,rim,fill,new T.HemisphereLight(0xfffeff,0xf0e7e0,.44))
  scene.environment=jewelry?silver:studio
  scene.environmentIntensity=jewelry?.28:.78
  if(jewelry){
    key.intensity=1.4;rim.intensity=.8;fill.intensity=.27
  }
  if(id==='velvetBand'){
    rim.position.set(2,.22,-2)
    rim.intensity=34;fill.intensity=3
    scene.environmentIntensity=4
  }
  return key
}
// Project the outsole contact patches through the same camera as the
// footwear. Each boot has its own footprint even in a staggered pair.
function footprint(c,mesh,w,h,r){
  const p=mesh.geometry.attributes.position
  const point=new T.Vector3()
  const sole={left:[],right:[]}
  for(let i=0;i<p.count;i++){
    point.fromBufferAttribute(p,i)
    if(point.y>-.012)continue
    const side=point.x<0?'left':'right'
    point.applyMatrix4(mesh.matrixWorld)
    sole[side].push([w*(.5+point.x/r),h*.5-w*point.y/r])
  }
  for(const steps of Object.values(sole)){
    if(!steps.length)continue
    const x=steps.map(a=>a[0]),y=steps.map(a=>a[1])
    const l=Math.min(...x),b=Math.max(...y),width=Math.max(...x)-l
    const depth=Math.max(b-Math.min(...y),w*.016)
    c.save()
    c.translate(l+.51*width,b-depth*.16)
    c.scale(width*.72,depth*.55)
    const shade=c.createRadialGradient(0,0,0,0,0,1)
    shade.addColorStop(0,'rgba(22,19,15,.81)')
    shade.addColorStop(.48,'rgba(36,32,27,.53)')
    shade.addColorStop(1,'rgba(52,47,42,0)')
    c.fillStyle=shade
    c.fillRect(-1,-1,2,2)
    c.restore()
  }
}

// Azimuth and elevation in degrees. Preserve toe lift and the visible
// turn of each sole. Show the openings and the inside of hems from above.
const photo={
  motoJacket:[-24,7],
  glasses:[-40,16],beanie:[-42,7],boots:[-54,10],buckles:[-54,10],strider:[-54,10],highTops:[-54,10],
  crossChain:[-8,8],pendant:[-7,8],lockChain:[-9,8],hipChain:[-22,16],eyeletBelt:[-28,11],
  choker:[-25,24],velvetBand:[-27,25],checkShirt:[-27,6],plaidMini:[-35,12],plaidInk:[-35,12],
  cargo:[-32,6],meshTop:[-23,9],tourTee:[-22,5],laceTie:[-22,8],knitCrew:[-37,9],hoodie:[-34,7]
}
const looks=new Map(nightLooks.map(v=>['look-'+v.ref,v]))
window.all=[...nightPresets.map(p=>p.id),...looks.keys()]
window.capture=({id,side})=>{
  const w=528,scale=3
  const look=looks.get(id),scene=new T.Scene(),group=new T.Group()
  const items=look?makeLook({ids:look.ids.filter(s=>s!=='tights')},null).items:[addGarmentPreset({look:{}},id)]
  if(look?.ids.includes('tights'))group.add(hosiery(frame,body,look.ref))
  for(const item of items)group.add(build(item,look))
  const front=photo[id]??(look?[-21,3]:[-32,9])
  const profile=look?[-77,3]:shoes.includes(id)?[-84,5]:
    ['pendant','crossChain','lockChain','hipChain'].includes(id)?[-56,19]:
    ['choker','velvetBand','eyeletBelt'].includes(id)?[-81,10]:[-77,7]
  const [azimuth,elevation]=side?profile:front
  group.rotation.set(elevation*rad,azimuth*rad,0,'XYZ')
  group.updateMatrixWorld()
  const box=new T.Box3().setFromObject(group,true),center=box.getCenter(new T.Vector3()),size=box.getSize(new T.Vector3())
  group.position.copy(center).multiplyScalar(-1)
  scene.add(group)
  const aspect=look?.75:1.1
  const h=Math.round(w/aspect)
  const r=max(size.x,size.y*aspect)/(look?.935:.892)
  const key=lights(scene,max(r,r/aspect),id)
  const cam=new T.OrthographicCamera(-r*.5,r*.5,r*.5/aspect,-r*.5/aspect,.01,15)
  cam.position.set(0,0,4)
  renderer.setSize(w*scale,h*scale)
  renderer.render(scene,cam)
  const result=document.createElement('canvas')
  result.width=w;result.height=h
  const c=result.getContext('2d')
  const backdrop=c.createRadialGradient(w*.38,h*.31,0,w*.42,h*.48,max(w,h)*.76)
  backdrop.addColorStop(0,'#f7f6f3');backdrop.addColorStop(1,'#dedbd5')
  c.fillStyle=backdrop;c.fillRect(0,0,w,h)
  c.save()
  c.translate(w*.51,h*.5+w*(size.y*.505/r+.018));c.scale(.49*size.x/r,.054)
  const shadow=c.createRadialGradient(0,0,0,0,0,w*.99)
  shadow.addColorStop(0,'rgba(47,36,21,0.23)');shadow.addColorStop(1,'rgba(58,51,47,0)')
  c.fillStyle=shadow;c.fillRect(-w,-w,2*w,2*w);c.restore()
  const feet=group.children.find(mesh=>shoes.includes(mesh.userData.type))
  if(feet)footprint(c,feet,w,h,r)
  c.imageSmoothingQuality='high'
  c.drawImage(renderer.domElement,0,0,w,h)
  key.shadow.dispose()
  for(const mesh of group.children){mesh.geometry.dispose();mesh.material.forEach(m=>m.dispose())}
  return result.toDataURL('image/webp',.95)
}
