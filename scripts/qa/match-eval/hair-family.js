// Original stock-only range study. Millimetres about scalpOrigin, front-view X.
import {authorHair} from '../../../src/hair-studio/author.js'
import {finishDesign} from '../../../src/hair-studio/design/fit.js'
const {sin,cos,PI}=Math
export const families=['paired','single','loose']
export function family(kind,{lift=10,part=-8,length=321,separation=87,drop=82,wave=11,fringe=1,escape=1}={}){
  if(!families.includes(kind))throw Error('Unknown route')
  const locks=[],ties=[],paired=kind==='paired',loose=kind==='loose'
  for(const s of [-1,1]){
    const name=s<0?'West':'East'
    const tie=[paired?s*separation:0,-drop,paired?-69:-111]
    if(!loose&&(paired||s<0))ties.push(tie)
    const add=(region,i,points,width,depth,weight,pin,stagger=9,variation=.32)=>
      locks.push({name:name+' '+region+' '+i,points,width,depth,weight,pin,stagger,variation})
    // Fan the part across the midline at its roots. The highest station
    // crosses the part before descent, instead of lifting the two temples.
    for(let i=0;i<24;i++){
      const u=i/23,z=75-158*u,x=part*(1-u)-s*(6+2*cos(i))
      const y=111*Math.sqrt(1-(x/84)**2-(z/105)**2)
      const a=.82+2.31*u,side=sin(a),back=cos(a),j=sin(i*7+s)
      const path=[[x,y,z]]
      for(const t of [.14,.32,.51,.7,.86,1]){
        const k=sin(PI*t/2),h=cos(PI*t/2)
        path.push([x*(1-k)+s*(98+2*j)*k*side,
          (y+lift*Math.min(1,t*6)+5)*h+sin(PI*t)*(7+10*Math.abs(back))+11*k,
          z+(128*back-z)*k*k+6*sin(PI*t)*back])
      }
      if(!loose){
        // Wrap the side around the ear and draw the back down the nape.
        const b=a+(2.27-a)*.46
        path.push([s*111*sin(b),-22,118*cos(b)])
        const c=paired?2.23+(a-2.23)*.29:2.91+(a-2.91)*.17
        path.push([s*104*sin(c),-54,116*cos(c)])
        for(const offset of [13,0,-15])
          path.push([tie[0]+s*3*j,tie[1]+offset,tie[2]+3*cos(i*2)])
      }
      const start=path.at(-1)
      for(let n=1;n<=10;n++){
        const t=n/10,k=sin(PI*t/2),p=i*2.4+s
        const center=loose?side*102:paired?115:0
        const breadth=loose?10:paired?23:43
        const reach=length-28*(1+j)-(!loose?0:48*(1-u))
        const xx=s*(center+breadth*cos(p)+wave*sin(8*t+u*2)+12*sin(PI*t))
        const zz=loose?(i<7?124+22*cos(p):-124+22*cos(p)): -147+27*sin(p)+9*cos(9*t)
        path.push([start[0]+k*(xx-start[0]),start[1]-t*(reach+start[1]),start[2]+k*(zz-start[2])])
      }
      add('fall',i,path,loose?25:15,10,22,loose?.44:.81,17)
    }
    // Short overlapping sublayer protects temple, rear and the scalp seam.
    for(let i=0;i<11;i++){
      const t=i/10,a=.96+2.17*t
      const path=[[part-s*10,104,39-86*t]]
      for(let j=1;j<=7;j++){
        const v=j/7,ang=a+.28*(loose?0:1)*v*v*(2.2-a)
        path.push([s*103*sin(ang)*sin(v*1.66),115*cos(v*1.66),110*cos(ang)*sin(v*1.66)])
      }
      if(loose)path.push([s*110*sin(a),-102,110*cos(a)])
      else path.push([s*101*sin(a+.55*(2.4-a)),-48,114*cos(a+.55*(2.4-a))],tie)
      add('lining',i,path,31,10,18,.94,3,.15)
    }
    // Cross the centre with short, overlapping paths from alternating roots.
    for(let i=0;i<6;i++){
      const z=54-i*20
      add('crest',i,[[-s*27,92,z],[-s*13,116-z*z/200,z],[s*11,124-z*z/200,z-7],
        [s*43,109-z*z/190,z-17],[s*66,77-z*z/200,z-32]],25,8,10,.94,5)
    }
    if(!loose)for(let i=0;i<7;i++){
      const x=i*7
      add('nape',i,[[-s*9,78,-69],[s*x*.7,53,-110],[s*x,3,-121],
        [s*x,-35,-115],[s*(paired?x+12:x*.6),-58,-107],tie],25,9,14,.96,2)
    }
    // Shingle the junction between forehead wisps and the swept temple.
    for(let i=0;i<4;i++){
      const u=i/3
      add('temple',i,[[s*(9+13*u),89,57],[s*(23+18*u),82,89],
        [s*(42+19*u),60,110-13*u],[s*(65+12*u),31,99-11*u],
        [s*86,3-12*u,69],[s*89,-38-22*u,52]],22,8,14,.83,6,.52)
    }
    for(let i=0;i<4;i++){
      const q=i/3
      add('escape',i,[[s*38,88,39],[s*73,69,69],[s*87,25,62],[s*(82+7*q),-26,85],
        [s*(84+11*q),-68,57],[s*(74+18*q),-89-57*q,68]],13,6,6*escape,.53,12,.74)
    }
    for(let i=0;i<8;i++){
      const t=i/7
      add('fringe',i,[[part+s*i,94,54],[part+s*(6+18*t),89,85],
        [s*(4+45*t),55,112-13*t],[s*(2+61*t),28,124-18*t],
        [s*(-4+77*t),15-36*t**4+4*sin(i+s),119-17*t*t]],10,5,3*fringe,.66,7,.8)
    }
  }
  const recipe={version:1,seed:17,name:kind,locks,color:'#694332',rootColor:'#37251e',accent:'#94644b'}
  const hair=authorHair(recipe)
  finishDesign(hair.groom,{})
  hair.groom.rootFade=4
  return {...hair,ties}
}
