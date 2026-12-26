import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
export const hash=b=>createHash('sha256').update(b).digest('hex')
export const sha='23515d4ec67598349b2912061e060dbc9cf6c0f0'
export async function targets(root){
  const text=await readFile(join(root,'verdict.txt'),'utf8')
  assert.equal(hash(text),'6836cbc235d543e4430a5bad93c12318e0adc4e3b5e2fa59333be4a396736022')
  const verdict=JSON.parse(text.split('\nINCONCLUSIVE')[0])
  const manifest=JSON.parse(await readFile(new URL('../../../tests/app/fixtures/match-eval-manifest.json',import.meta.url)))
  const keys=verdict.paired.filter(x=>['bright','directional'].includes(x.group)).map(x=>x.key)
  assert.equal(hash(keys.join('\n')),'5b2ee64cf6a4ec634daf4370bcb199b63fee8e7ffa89fec79b9e85a178e1b4b4')
  return Promise.all(keys.map(async key=>{
    const ref=manifest.images.find(x=>x.key===key)
    assert(ref&&!ref.private&&/^[-\w.]+\.jpg$/.test(ref.file))
    const [a,b]=await Promise.all(['A','B'].map(async arm=>{
      const row=JSON.parse(await readFile(join(root,arm,key+'.json')))
      assert(row.sha===sha&&row.mode===arm&&row.key===key&&row.file===ref.file&&row.renderer===verdict.renderer&&!row.drift)
      return row
    }))
    assert.equal(a.source,b.source)
    assert.deepEqual(a.selected,b.selected)
    return {...a,crop:ref.crop}
  }))
}

export function validate(a,b,{scoresOnly=false}={}){
  for(const k of ['sha','renderer','key','source','before','after','ids','selected','pipeline','processing','hair'])
    assert.deepEqual(b[k],a[k],a.key+' mismatch '+k)
  assert(!b.skip&&!b.drift&&b.fitCompleted)
  for(const arm of ['display','exposure','fit']){
    for(const id of a.ids){
      const site=r=>r.scores[arm].sites.find(s=>s.id===id)
      for(const k of ['target','render'])
        assert(Math.abs(site(a)[k][0]-site(b)[k][0])<=.25,a.key+' L* mismatch '+arm+' '+id+' '+k)
    }
  }
  if(!scoresOnly)for(const k of ['source','studio','exposure','fit'])assert(b.images[k].startsWith('data:image/png;base64,'))
}

// Similarity in top-down pixels. detect() already unflips coordinates but
// the retry's pixels and landmark indices still need to be unmirrored.
export function align(source,render){
  function eyes(face){
    const {width,height}=face.pixels
    return (face.retry?[263,33]:[33,263]).map(i=>{
      const p=face.points[i]
      return [width/2+p.x*height,height*(.5-p.y)]
    })
  }
  const [[x,y],[u,v]]=eyes(source),[[X,Y],[U,V]]=eyes(render)
  const dx=u-x,dy=v-y,n=dx*dx+dy*dy
  const a=((U-X)*dx+(V-Y)*dy)/n,b=((V-Y)*dx-(U-X)*dy)/n
  if(!Number.isFinite(a+b)||a*a+b*b===0)throw Error('Cannot register source eyes')
  return [a,b,-b,a,X-a*x+b*y,Y-b*x-a*y]
}

// Substituted for the search tail only, in the disposable eval page.
function capture({photo,shown,out,read,test,align}){
  const c=Object.assign(document.createElement('canvas'),{width:640,height:768})
  const g=c.getContext('2d'),pixels=photo.pixels
  const src=Object.assign(document.createElement('canvas'),{width:pixels.width,height:pixels.height})
  src.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(pixels.data),pixels.width,pixels.height),0,0)
  g.save()
  g.setTransform(...align(photo,shown))
  if(pixels.reverse){g.translate(src.width,0);g.scale(-1,1)}
  g.drawImage(src,0,0)
  g.restore()
  out.images={source:c.toDataURL()}
  out.selected=window.archivedLighting
  for(const arm of ['studio','exposure','fit']){
    const image=arm==='studio'?shown.display:read(out.selected[arm]).image
    g.putImageData(image,0,0)
    out.images[arm]=c.toDataURL()
    if(arm!=='studio')out.scores[arm]=test(image)
  }
}

// Read only after every still is captured. The diagnostic can resample
// the very same pixels with an earlier run's indices, without another draw.
function trace({out,shown,hidden,grid,measure,view,photo}){
  const pixels=shown.display
  const baseline=window.firstGrid??grid
  const read=(template,shift)=>measure({...template,sites:template.sites.map(site=>({
    ...site,halves:site.halves.map(h=>({...h,indices:h.indices.map(i=>i+4*shift)}))
  }))},pixels,1).sites.map(s=>[s.id,s.render[0]])
  const anchors=face=>Object.fromEntries([33,263,50,280,151,199,1].map(i=>[i,face.points[i]]))
  out.trace={grid,photo:anchors(photo),render:anchors(shown),retry:[photo.retry,shown.retry],
    matrix:view.projectionMatrix.clone().multiply(view.matrixWorldInverse).toArray(),
    locked:read(baseline,0),offsets:[-640,-1,0,1,640].map(i=>read(grid,i))}
  // Hash the actual scoring buffers, including masks, separately from PNGs.
  return Promise.all(Object.entries({display:pixels.data,studio:shown.pixels.data,
    skin:shown.skin.data,hair:shown.hair.data,hiddenSkin:hidden.skin.data,
    sourceSkin:photo.skin.data,sourceHair:photo.hair.data}).map(async([key,bytes])=>{
    const digest=await crypto.subtle.digest('SHA-256',bytes)
    out.trace[key]=Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('')
  }))
}

export function replayModule(code){
  const marker='  // Match the wizard lighting-only pass'
  assert.equal(code.split(marker).length,2)
  return code.slice(0,code.indexOf(marker))+'  ;('+capture.toString()+')({photo,shown,out,read,test,align:'+align.toString()+'})\n  await ('+trace.toString()+')({out,shown,hidden,grid,measure,view,photo})\n}\n'
}
