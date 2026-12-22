import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {chromium} from 'playwright-core'
import {comparisonSheet} from '../../src/wizard/comparison.js'

test('unsupported stages and cancelled comparisons stop before drawing',async()=>{
  await assert.rejects(comparisonSheet({nodeId:'previews'}),/fitting branch/)
  await assert.rejects(comparisonSheet({nodeId:'body',signal:AbortSignal.abort()}),{name:'AbortError'})
})

// WIZARD_BROWSER=1 node --test tests/wizard/comparison.test.mjs
if(process.env.WIZARD_BROWSER==='1')test('both layouts preserve all four frames and orientation, even on a different capture aspect',async t=>{
  const source=await readFile(new URL('../../src/wizard/comparison.js',import.meta.url))
  const browser=await chromium.launch({channel:'chrome',headless:true})
  t.after(()=>browser.close())
  const page=await browser.newPage()
  await page.route('**/*',route=>route.abort())
  const layouts=await page.evaluate(async source=>{
    const {comparisonSheet}=await import('data:text/javascript;base64,'+source)
    const layouts=[]
    for(const nodeId of ['body','head','clothing','hair']){
      const portrait=nodeId==='head'||nodeId==='hair'
      async function frame(side,result){
        const canvas=document.createElement('canvas')
        canvas.width=result?(portrait?360:240):320
        canvas.height=360
        const g=canvas.getContext('2d'),x=canvas.width/2
        g.fillStyle=result?'#525c67':'#c9c9c9'
        g.fillRect(0,0,canvas.width,canvas.height)
        g.translate(x,portrait?150:42)
        if(portrait)g.scale(4,4)
        g.fillStyle='#c99171'
        g.fillRect(-9,10,18,46)
        g.beginPath()
        g.ellipse(0,0,22,28,0,0,2*Math.PI)
        g.fill()
        if(side)g.fillRect(-30,0,12,6)
        g.fillStyle='#45332b'
        g.fillRect(-14,-6,6,5)
        if(!side)g.fillRect(8,-6,6,5)
        g.fillStyle=side?'#294861':'#635579'
        g.fillRect(-25,35,50,134)
        if(!side)g.fillRect(10-x,35,2*x-20,17)
        g.fillStyle='#222b39'
        g.fillRect(-25,169,22,122)
        g.fillRect(3,169,22,122)
        g.resetTransform()
        // Four asymmetric fiducials touching the outermost image edges.
        for(const [i,color] of ['red','blue','lime','yellow'].entries()){
          g.fillStyle=color
          g.fillRect(i%2?canvas.width-8:0,i<2?0:352,8,8)
        }
        g.fillStyle=side?'#ffaa00':'#00aaff'
        g.fillRect(x-4,0,8,8)
        return new Promise(resolve=>canvas.toBlob(resolve))
      }
      const input={nodeId,reference:{front:await frame(false,false),side:await frame(true,false)},
        result:{front:await frame(false,true),side:await frame(true,true)}}
      const file=await comparisonSheet(input)
      const image=await createImageBitmap(file)
      const canvas=document.createElement('canvas')
      canvas.width=image.width
      canvas.height=image.height
      const ctx=canvas.getContext('2d')
      ctx.drawImage(image,0,0)
      const pixels=[]
      for(let index=0;index<4;index++){
        const result=index%2,side=index>1
        const x=portrait?(result?1784:616):(side?1600:0)+(result?1188:412)
        const y=portrait?(side?1800:600):805
        const height=portrait?1000:855
        const scale=height/360
        const width=(result?(portrait?360:240):320)*scale
        pixels.push(Array.from(ctx.getImageData(x,y-height/2+4*scale,1,1).data.slice(0,3)))
        for(const dy of [-1,1])for(const dx of [-1,1]){
          const px=x+dx*(width/2-4*scale),py=y+dy*(height/2-4*scale)
          pixels.push(Array.from(ctx.getImageData(px,py,1,1).data.slice(0,3)))
        }
      }
      layouts.push({nodeId,size:file.size,name:file.name,width:image.width,height:image.height,pixels})
      image.close()
    }
    return layouts
  },source.toString('base64'))
  for(const {nodeId,size,name,width,height,pixels} of layouts){
    const portrait=nodeId==='head'||nodeId==='hair'
    assert.deepEqual([width,height],portrait?[2400,2400]:[3200,1600])
    assert.equal(name,nodeId+'-review.png')
    assert.ok(size<12*1024*1024)
    const corners=[[255,0,0],[0,0,255],[0,255,0],[255,255,0]]
    const front=[[0,170,255],...corners],side=[[255,170,0],...corners]
    assert.deepEqual(pixels,[...front,...front,...side,...side])
  }
})
