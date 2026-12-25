// Original development range study. Millimetres about scalpOrigin, front-view X.
import {authorHair} from '../../../src/hair-studio/author.js'
import {finishDesign} from '../../../src/hair-studio/design/fit.js'
const {sin,cos,PI}=Math
export const families=['paired','single','loose']
export function family(kind,{lift=10,part=-8,length=321,separation=87,drop=82,wave=11,fringe=1,escape=1,
  offset=0,skew=6,sweep=0,release='fall',carry=0,curl=false}={}){
  if(!families.includes(kind))throw Error('Unknown route')
  const locks=[],ties=[],paired=kind==='paired',loose=kind==='loose'
  for(const s of [-1,1]){
    const name=s<0?'West':'East'
    const tie=[paired?s*separation:offset,-drop,paired?-69:-111+Math.abs(offset)*.1]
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
        const b=a+(2.27-a)*.34
        path.push([s*102*sin(b),-22+3*j,116*cos(b)])
        const c=paired?2.19+(a-2.19)*.32:2.91+(a-2.91)*.17
        path.push([s*101*sin(c),-drop*.65,116*cos(c)])
        if(offset)path.push([offset*.65,-drop*.84,-112])
        for(const offset of [13,0,-15])
          path.push([tie[0]+s*3*j,tie[1]+offset,tie[2]+3*cos(i*2)])
      }
      const start=path.at(-1)
      for(let n=1;n<=10;n++){
        const t=n/10,k=sin(PI*t/2),p=i*2.4+s
        const center=loose?side*102:paired?115:0
        const breadth=loose?10:paired?23:43
        const reach=length-28*(1+j)-(loose?44*(1-u):0)+s*skew
        const y=start[1]-t*(reach+start[1])
        if(release==='bun'){
          const theta=t*PI*2.25+u
          path.push([s*(18+17*u)*sin(theta),-drop+29*cos(theta),-132-21*sin(t*PI)+8*j])
          continue
        }
        // Change depth only after passing the jaw. Earlier versions ran a
        // straight diagonal from the temple to a point in front of the chin.
        if(loose){
          const front=i<6,fall=Math.min(1,Math.max(0,(-y-88)/130))
          const phase=(curl?23:9)*t+u*5+s*.3
          const x=side*111+15+(wave*sin(phase)*Math.min(1,t*3)+skew*.36*s)*Math.min(1,Math.max(.15,-y/165))
          const z=front?35+fall*(73+10*cos(p)):Math.min(15,start[2])-t*78
          path.push([s*x,y,z+wave*.42*cos(phase)])
          continue
        }
        const direction=carry===2?s:carry
        const braid=release==='braid',phase=2*PI*(i%3)/3+17*t
        const shift=braid?12*sin(phase):breadth*cos(p)+wave*sin(8*t+u*2+s*.46)
        const xx=direction?direction*(114+12*sin(PI*t))+shift*.58:s*(center+shift+12*sin(PI*t))
        const zz=direction?-150:-148
        const lateral=k
        path.push([start[0]+lateral*(xx-start[0]),y,
          start[2]+k*(zz-start[2]+(braid?8*cos(phase):24*sin(p)+9*cos(9*t)))])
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
    if(loose)for(let i=0;i<5;i++){
      const x=i*9
      add('nape',i,[[-s*8,81,-66],[s*x,43,-111],[s*x,0,-117],
        [s*x,-70,-120],[s*(x+2),-118,-126],[s*(x+10),-length*.82,-129]],22,8,12,.55,12)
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
      if(!escape)break
      const q=i/3
      add('escape',i,[[s*38,88,39],[s*73,69,69],[s*87,25,62],[s*(88+7*q),-26,61],
        [s*(93+9*q),-68,28],[s*(89+13*q),-85-47*q,36]],13,6,6*escape,.53,12,.74)
    }
    for(let i=0;i<8;i++){
      if(!fringe){
        if(i>=4)break
        add('hairline',i,[[part+s*i,87,62],[s*(10+i*4),83,86],[s*50,69,88-i*4],
          [s*76,47,72-i*5],[s*88,14,51-i*4]],21,7,13,.88,5)
        continue
      }
      const t=i/7,x=s*(-4+61*t)+sweep*24
      add('fringe',i,[[part+s*i,94,54],[part+s*(6+18*t),89,85],
        [s*(4+45*t)+sweep*7,55,112-13*t],[s*(2+54*t)+sweep*16,28+13*Math.abs(sweep),124-14*t+7*Math.abs(sweep)],
        [x,15+13*Math.abs(sweep)-22*t**4+4*sin(i+s),124-18*(x/75)**2]],10,5,3*fringe,.66,7,.8)
    }
  }
  const recipe={version:1,seed:17,name:kind,locks,color:'#694332',rootColor:'#37251e',accent:'#94644b'}
  const hair=authorHair(recipe)
  finishDesign(hair.groom,{})
  hair.groom.rootFade=4
  return {...hair,ties}
}
