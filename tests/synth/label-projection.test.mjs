import {test} from 'node:test'
import assert from 'node:assert/strict'
import {projectVertices,multiply,viewDepth,visibility} from '../../scripts/synth/project.js'

// Hand-built OpenGL perspective camera: 90 degree vertical field of view,
// aspect 1, near 1, far 3, looking down -Z from the origin (column-major).
const P=[1,0,0,0, 0,1,0,0, 0,0,-2,-1, 0,0,-3,0]
const I=[1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]
const translate=(x,y,z)=>[1,0,0,0, 0,1,0,0, 0,0,1,0, x,y,z,1]
const close=(a,b,msg)=>assert.ok(Math.abs(a-b)<1e-9,`${msg}: ${a} != ${b}`)

test('labels land at the literal pixel each vertex projects to (origin top-left, y down)',()=>{
  // At depth 2 the half field of view spans 2 units, so x=1 is half way to
  // the right edge and y=1 half way to the top edge.
  const positions=[0,0,-2, 1,0,-2, 0,1,-2, -2,-1,-4]
  const p=projectVertices(positions,[0,1,2,3],I,P,100,100)
  const expected=[[50,50,2],[75,50,2],[50,25,2],[25,62.5,4]]
  expected.forEach(([x,y,w],i)=>{
    close(p[4*i],x,`x of vertex ${i}`)
    close(p[4*i+1],y,`y of vertex ${i}`)
    close(p[4*i+3],w,`w of vertex ${i}`)
  })
  close(p[2],.5,'NDC depth at distance 2')
})

test('only the requested ids are projected, in the requested order',()=>{
  const p=projectVertices([9,9,9, 1,0,-2, 0,0,-2],[2,1],I,P,100,100)
  assert.equal(p.length,8)
  close(p[0],50,'first label is vertex 2');close(p[4],75,'second label is vertex 1')
})

test('model and view matrices compose: projection * view * model',()=>{
  // Vertex at x=.5 in object space, object moved to z=-1, camera at z=+1: the
  // vertex is 2 in front of the camera and .5 to the right: NDC x = .5/2.
  const view=translate(0,0,-1) // inverse of a camera at z=+1
  const p=projectVertices([.5,0,0],[0],translate(0,0,-1),multiply(P,view),200,100)
  close(p[0],125,'x on a 200 px wide image (NDC .25)')
  close(p[1],50,'y')
  close(p[3],2,'w')
})

test('view depth inverts the depth-buffer value',()=>{
  close(viewDepth(.75,1,3),2,'buffer .75 at near 1 far 3')
  close(viewDepth(0,1,3),1,'near plane')
  close(viewDepth(1,1,3),3,'far plane')
})

test('visibility: own pixel, contour, hidden and outside',()=>{
  // Labels as [x, y, ndcZ, w]. Surface drawn at view depth 2 (buffer .75)
  // everywhere except pixel column 0, which is empty.
  const depth=(x)=>x===0?1:.75
  const labels=[
    5.5,5.5,0,2,     // on the surface: visible
    5.5,5.5,0,2.5,   // .5 behind the surface: hidden
    0.5,5.5,0,2,     // own pixel empty, neighbour at its depth: contour
    12,5,0,2,        // outside a 10 px image
    5,5,0,-1         // behind the camera
  ]
  assert.deepEqual([...visibility(labels,depth,10,10,1,3)],[2,0,1,0,0])
})
