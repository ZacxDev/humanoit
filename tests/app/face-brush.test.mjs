import test from 'node:test'
import assert from 'node:assert/strict'
import {OrthographicCamera,Vector3} from 'three'
import {pickFaceVertex,trackFaceBrush} from '../../src/app/face-brush.js'

test('the brush takes visible skin only from the displayed face picker',()=>{
  const camera=new OrthographicCamera(-1,1,1,-1)
  const position=new Vector3(),model={}
  let hit={face:true,id:0,normal:new Vector3(0,0,1)}
  const picker={query(m,ray,p){
    assert.equal(m,model);assert.equal(p,position)
    assert.equal(ray.origin.x,.25)
    return hit
  }}
  const ctx={body:{head:{picker}},stage:{camera,model,figure:{group:{position}}}}
  const pick=()=>pickFaceVertex(ctx,{x:.25,y:0})
  assert.equal(pick(),0)
  hit.normal.negate()
  assert.equal(pick(),undefined)
  hit={face:false}
  assert.equal(pick(),undefined)
  hit=null
  assert.equal(pick(),undefined)
})

// A fake display clock makes the same pointer sequence repeatable at
// different frame rates, including a long pause between rendered frames.
function gesture({local=true,change=true,cost=0}={}){
  const view=new EventTarget(),doc=new EventTarget()
  const canvas={ownerDocument:doc,hasPointerCapture:()=>false}
  let now=0,frame=null,inside=true,active=true
  view.performance={now:()=>now}
  view.requestAnimationFrame=fn=>{frame=fn;return 1}
  view.cancelAnimationFrame=()=>{frame=null}
  doc.defaultView=view;doc.elementFromPoint=()=>inside?canvas:null
  const dabs=[],picks=[],pauses=[],messages=[],ends=[]
  const event={pointerId:1,clientX:0,clientY:0,target:canvas}
  const ctx={
    s:{head:{smoothing:{chin:7,paint:{5:20}}}},pending:null,undo:[],
    precision:{brush:{mode:'Smooth'}},stage:{orbit:{enabled:true}},
    view:{stop(){}},guides:{paint(){}},notify:text=>messages.push(text),
    edit(write,phase){
      this.pending??={s:structuredClone(this.s)}
      write(this.s)
      if(phase==='end'){
        if(JSON.stringify(this.s)!==JSON.stringify(this.pending.s))this.undo.push(this.pending)
        this.pending=null
      }
    }
  }
  const stroke={
    canDab:id=>id!==50,
    dab(id,passes=1){dabs.push([id,passes]);now+=cost*passes;return change?{[id]:dabs.length}:null}
  }
  const cancel=trackFaceBrush(ctx,event,{
    vertex:0,local,stroke,spacing:10,pick:x=>{picks.push(x);return x<0?undefined:x},active:()=>active,
    write:(s,r)=>{s.head[local?'localSmoothing':'smoothing']=r},done:v=>ends.push(v),
    cursor:id=>{if((pauses.at(-1)??false)!==(id==null))pauses.push(id==null)}
  })
  const emit=(type,x=0,extra={})=>view.dispatchEvent(Object.assign(new Event(type,{cancelable:true}),
    {pointerId:1,clientX:x,clientY:0,...extra}))
  return {ctx,dabs,picks,messages,pauses,ends,cancel,emit,advance:t=>{now=t;frame?.()},
    inside:v=>{inside=v},navigate:()=>{active=false}}
}

test('a press stamps once, hold uses elapsed time, a release commits one undo',()=>{
  for(const times of [[40,124,125,200,250,375,500],[300,500]]){
    const g=gesture()
    assert.equal(g.ctx.stage.orbit.enabled,false)
    assert.deepEqual(g.dabs,[[0,1]])
    for(const t of times)g.advance(t)
    assert.equal(g.dabs.reduce((sum,[,passes])=>sum+passes,0),5)
    g.advance(8000)
    assert.equal(g.dabs.at(-1)[1],4)
    const count=g.dabs.length
    g.emit('pointerup');g.advance(9000)
    assert.equal(g.dabs.length,count)
    assert.equal(g.ctx.stage.orbit.enabled,true)
    assert.equal(g.ctx.pending,null)
    assert.equal(g.ctx.undo.length,1)
    assert.deepEqual(g.ends,[false])
  }
})

test('holding a point keeps its original vertex until the pointer moves or leaves the canvas',()=>{
  const g=gesture()
  g.advance(125)
  assert.deepEqual(g.picks,[])
  g.emit('pointermove',10);g.advance(250);g.advance(375)
  assert.deepEqual(g.picks,[10])
  g.inside(false);g.advance(500)
  g.inside(true);g.advance(625)
  assert.deepEqual(g.picks,[10,10])
  g.emit('pointerup',10)
  assert.deepEqual(g.dabs,[[0,1],[0,1],[10,1],[10,1],[10,1]])
})

test('a drag pauses outside the canvas, on a miss or on protected skin and flushes its endpoint',()=>{
  const g=gesture()
  g.emit('pointermove',30);g.advance(16)
  assert.deepEqual(g.dabs,[[0,1],[10,1],[20,1],[30,1]])
  g.inside(false);g.advance(500)
  g.inside(true);g.emit('pointermove',-20);g.advance(1000)
  g.emit('pointermove',50);g.advance(1500)
  assert.equal(g.dabs.length,4)
  g.emit('pointermove',80);g.advance(2000)
  assert.deepEqual(g.pauses,[true,false])
  assert.deepEqual(g.dabs.at(-1),[80,1])
  g.emit('pointerup',85)
  assert.deepEqual(g.dabs.at(-1),[85,1])
  assert.equal(g.ctx.undo.length,1)
})

test('cancellation rolls back local changes, releases orbit and removes listeners',()=>{
  for(const action of ['Escape','blur','pointercancel','lostpointercapture','navigate','dispose']){
    const g=gesture()
    assert.equal(g.emit('keydown',0,{key:'z',ctrlKey:true}),false)
    assert.equal(g.emit('keydown',0,{key:'s',metaKey:true}),false)
    assert.equal(g.ctx.stage.orbit.enabled,false)
    if(action==='Escape')g.emit('keydown',0,{key:'Escape'})
    else if(action==='navigate'){g.navigate();g.advance(16)}
    else if(action==='dispose')g.cancel()
    else g.emit(action)
    g.emit('pointerup',30);g.advance(300)
    assert.deepEqual(g.ends,[true])
    assert.equal(g.ctx.stage.orbit.enabled,true)
    assert.equal(g.ctx.pending,null)
    assert.equal(g.ctx.undo.length,0)
    assert.deepEqual(g.ctx.s.head,{smoothing:{chin:7,paint:{5:20}}})
    assert.deepEqual(g.dabs,[[0,1]])
  }
})

test('empty and legacy strokes do not repeat edits or create empty history entries',()=>{
  const empty=gesture({change:false})
  empty.advance(150);empty.emit('pointerup')
  assert.equal(empty.ctx.undo.length,0)
  assert.equal(empty.messages.length,1)
  const paint=gesture({local:false})
  paint.advance(2000);paint.emit('pointerup')
  assert.deepEqual(paint.dabs,[[0,1]])
})

test('a costly brush drops the backlog and does not repeat on pointer release',()=>{
  const g=gesture({cost:350})
  g.advance(350);g.advance(700);g.emit('pointerup')
  assert.deepEqual(g.dabs,[[0,1],[0,1],[0,1]])
  assert.equal(g.ctx.undo.length,1)
})

test('a stale stroke cannot write through a new project or end a different edit',()=>{
  const g=gesture(),project={head:{smoothing:{forehead:24}}},other={s:{head:{}}}
  g.ctx.s=project;g.ctx.pending=other
  g.advance(300);g.emit('pointerup')
  assert.deepEqual(g.dabs,[[0,1]])
  assert.equal(g.ctx.pending,other)
  assert.deepEqual(project.head,{smoothing:{forehead:24}})
  assert.equal(g.ctx.undo.length,0)
  assert.equal(g.ctx.stage.orbit.enabled,true)
})
