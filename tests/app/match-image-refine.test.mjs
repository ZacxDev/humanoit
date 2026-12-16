import {test} from 'node:test'
import assert from 'node:assert/strict'
import {matchImage} from '../../src/app/match-image/index.js'
import {face,scene} from './fixtures/match-image.mjs'

globalThis.window??=new EventTarget()

test('hair pigment: accent and roots follow the sample; sheen capped for dark hair only',async()=>{
  const {pigmentGroom}=await import('../../src/app/match-image/hair-pigment.js')
  const pack={cut:'custom',accent:'#352924',rootColor:'#211b17',gloss:36,strandChroma:94}
  assert.deepEqual(pigmentGroom(pack,'#090804'),{...pack,accent:'#090804',rootColor:'#090804',gloss:10})
  // Brown (luma ~79): the style's own gloss stays.
  assert.equal(pigmentGroom(pack,'#6b4a33').gloss,36)
  // Never raises gloss; a groom without gloss keeps none.
  assert.equal(pigmentGroom({...pack,gloss:6},'#090804').gloss,6)
  assert.equal('gloss' in pigmentGroom({accent:'#fff'},'#000000'),false)
  assert.equal(pigmentGroom({accent:'#fff'},'#000000').accent,'#000000')
  assert.equal(pigmentGroom(pack,'black'),pack)
  assert.equal(pigmentGroom(null,'#000000'),null)
})

test('a library cut applied from a photo takes the sampled colour in its accent, roots and sheen',async()=>{
  const hairScene=scene(),base=face({height:.32})
  const pts=base.points.map((p,i)=>hairScene.points[i]??p)
  const width=200,height=200,data=new Uint8Array(width*height)
  const cx=(pts[234].x+pts[454].x)/2,rx=Math.abs(pts[454].x-pts[234].x)/2,top=pts[10].y,chin=pts[152].y,cy=(top+chin)/2,ry=(top-chin)/2
  for(let v=0;v<height;v++)for(let u=0;u<width;u++){
    const x=(u+.5)/width-.5,y=.5-(v+.5)/height
    data[v*width+u]=((x-cx)/rx)**2+((y-cy)/ry)**2>1&&Math.abs(x-cx)<rx*2.2?1:0
  }
  const found={pose:null,face:{...base,points:pts},hair:{width,height,data}}
  const s={engine:'epic',attachments:{},head:{},look:{skin:'#c',hairColor:'#4f392c',hair:'none'},angles:{}}
  const ctx={s,loading:false,pending:null,motion:{active:false},fixed:false,dom:{busy:{textContent:''}},snapshot:()=>structuredClone(ctx.s),
    async task(_,fn){ctx.loading=true;try{return await fn()}finally{ctx.loading=false}},edit(w){w(ctx.s)},notify(){}}
  const style={source:'epic',cut:'Hair_M_BobStraight',id:'epic:Hair_M_BobStraight',name:'Bob Straight',length:'medium',fringe:false}
  await matchImage(ctx,{name:'p.jpg',type:'image/jpeg'},{decode:async()=>({image:{},release(){}}),detect:async()=>found,locked:async()=>false,bodyHeight:()=>1.7,
    pixels:()=>hairScene.pixels,
    compute:async(_,[pair],f,scope,{base})=>({results:[],outcome:{state:base,placements:[[pair.key,{x:0,height:.3}]],changed:[]}}),
    appearance:async(_,state)=>({state,info:{skin:{changed:0}}}),
    hairStyles:async()=>[style],
    groomFor:async()=>({groom:{cut:'Hair_M_BobStraight',accent:'#bc6746',rootColor:'#302522',gloss:36},item:null})})
  const g=ctx.s.look.groom
  assert.equal(ctx.s.look.hairColor,'#34221a')
  assert.deepEqual([g.accent,g.rootColor],['#34221a','#34221a'])
  // Sample luma ~36: cap 43 is above the style's 36, so the sheen stays.
  assert.equal(g.gloss,36)
})
