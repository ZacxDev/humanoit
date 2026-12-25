import test from 'node:test'
import assert from 'node:assert/strict'
import * as tint from '../../scripts/qa/match-eval/lid-tint.js'

const eyes=(a,b=a,u=0,v=u)=>[{rim:a,under:u},{rim:b,under:v}]
const photo=eyes(0),base=eyes(2)
test('exactly half a Lab unit of mean improvement is insufficient',()=>{
  assert.equal(tint.betterTint(photo,base,eyes(1.5)),false)
  assert.equal(tint.betterTint(photo,base,eyes(1.499)),true)
})
test('one improving eye cannot hide a worse rim or under-eye on either side',()=>{
  for(const order of [a=>a,a=>a.reverse()]){
    assert.equal(tint.betterTint(photo,base,order(eyes(0,2.25,0,1))),true)
    assert.equal(tint.betterTint(photo,base,order(eyes(0,2.251))),false)
    assert.equal(tint.betterTint(photo,base,order(eyes(0,2,0,1.001))),false)
  }
})
test('the historical narrowed cohort excludes exactly .33 eye widths',()=>{
  const pair=n=>[0,1].map(()=>({gaps:Array(5).fill(n),clearance:0}))
  assert.equal(tint.needsShape(pair(.33),pair(.4),.6),false)
  assert.equal(tint.needsShape(pair(.329),pair(.4),.6),true)
})

test('choose the lowest guarded error against frozen current, half wins ties',()=>{
  assert.equal(tint.chooseTint(photo,[base,eyes(1),eyes(.9)]),2)
  assert.equal(tint.chooseTint(photo,[base,eyes(1),eyes(1)]),1)
  assert.equal(tint.chooseTint(photo,[base,eyes(0,2.3),null]),0)
  assert.equal(tint.chooseTint(photo,[eyes(null),eyes(0),eyes(0)]),0)
})

test('fixed tint schedule includes duplicates, detects once and leaves controls alone',async()=>{
  const canvas={width:1,height:1,toDataURL:()=>'',getContext:()=>({getImageData:()=>({data:new Uint8Array(4)})})}
  for(const mode of ['current','select']){
    for(const value of [-99,0]){
      const draws=[],state={head:{},look:{skinEyeRed:-58,skinLidRed:value}}
      let detects=0
      const {record}=await tint.terminalTint({mode,state,draw:l=>{draws.push(l);return canvas},
        mesh:()=>1,controls:()=>state.look,detect:()=>{detects++;return null}})
      assert.equal(detects,1)
      assert.deepEqual(draws.map(l=>l.skinLidRed),value?[-99,-49,0,-99]:[0,0,0,0])
      assert.equal(record.selected,value)
      assert.ok(draws.every(l=>l.skinEyeRed===-58))
      assert.equal(state.look.skinLidRed,value)
    }
  }
})

test('terminal study refuses changed controls or even one moved mesh coordinate',async()=>{
  const v=new Float32Array([1,2,3])
  const model={positions:v,joints:v,head:{anchor:v,eyeLeft:v,eyeRight:v,teeth:v.slice()}}
  const mesh=()=>tint.meshDigest(model,{mesh:{geometry:{attributes:{position:{array:v}}}}})
  const state={head:{},look:{skinLidRed:12}}
  const canvas={width:1,height:1,toDataURL:()=>'',getContext:()=>({getImageData:()=>({data:new Uint8Array(4)})})}
  const args={mode:'select',state,mesh,controls:()=>structuredClone(state),detect:()=>null}
  await assert.rejects(tint.terminalTint({...args,draw:()=>{model.head.teeth[1]+=1e-5;return canvas}}),/geometry/)
  await assert.rejects(tint.terminalTint({...args,draw:()=>{state.head.width=20;return canvas}}),/controls/)
})

test('frozen sampling picks neutral on a green rim and leaves the rest of the look intact',async()=>{
  const points=[]
  for(const [o,i,c,lids,sign] of [
    [33,133,468,[161,160,159,158,157,163,144,145,153,154],1],
    [263,362,473,[388,387,386,385,384,390,373,374,380,381],-1]
  ]){
    const mark=(id,u,y)=>{points[id]={x:sign*(u-.75),y,confidence:1}}
    mark(o,0,0);mark(i,.5,0);mark(c,.25,0);mark(c+1,.15,0);mark(c+3,.35,0)
    lids.forEach((j,k)=>mark(j,.05+.1*(k%5),k<5?.075:-.075))
  }
  const image=value=>{
    const data=new Uint8ClampedArray(400*200*4)
    for(let i=0;i<data.length;i+=4){
      const y=Math.floor(i/1600)
      data.set([150,y>=118&&y<=122?130-value*.4:130,120,255],i)
    }
    return {width:400,height:200,data}
  }
  for(const mode of ['current','select']){
    const state={head:{},look:{skinEyeRed:-58,skinLidRed:-100}}
    const draws=[]
    const {record}=await tint.terminalTint({mode,state,face:{points,photo:image(0)},controls:()=>state,
      mesh:()=>1,detect:()=>({points}),draw:look=>{
        draws.push(look)
        return {width:400,height:200,getContext:()=>({getImageData:()=>image(look.skinLidRed)}),toDataURL:()=>''}
      }})
    assert.equal(record.winner,2)
    assert.equal(record.trials[2].error,0)
    assert.deepEqual(draws.map(l=>l.skinLidRed),[-100,-50,0,mode==='select'?0:-100])
    assert.deepEqual(draws.map(l=>l.skinEyeRed),[-58,-58,-58,-58])
    assert.equal(state.look.skinLidRed,-100)
  }
})

test('paired tint reporting rejects both committed decision and mesh drift',async t=>{
  const {mkdtemp,mkdir,writeFile,rm}=await import('node:fs/promises')
  const {tmpdir}=await import('node:os')
  const {spawnSync}=await import('node:child_process')
  const dir=await mkdtemp(tmpdir()+'/tint-')
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const file=dir+'/manifest.json',image={key:'synthetic'}
  await writeFile(file,JSON.stringify({images:[image]}))
  const dirs=['current','repeat','select'].map(d=>dir+'/'+d)
  const face={points:Array(264).fill({x:0,y:0})}
  const row=(mode,width,mesh)=>JSON.stringify({image,faceFit:true,found:{face},render:face,
    steps:[{region:'mouth',mouth:{value:width}}],tint:{mode,mesh,controls:{head:'stable'},
      index:0,trials:[0,1,2].map(value=>({value,error:0}))}})
  for(const d of dirs){
    await mkdir(d)
    await writeFile(d+'/meta.json',JSON.stringify({renderer:'synthetic'}))
    await writeFile(d+'/synthetic.json',row('current',12,'abc'))
  }
  for(const [width,mesh,status] of [[12,'abc',0],[13,'abc',1],[12,'def',1]]){
    await writeFile(dirs[2]+'/synthetic.json',row('select',width,mesh))
    const r=spawnSync(process.execPath,['scripts/qa/match-eval/compare-tint.mjs',file,...dirs],{encoding:'utf8'})
    assert.equal(r.status,status,r.stderr)
    if(status)assert.match(r.stderr,width===13?/width/:/mesh/)
  }
})
