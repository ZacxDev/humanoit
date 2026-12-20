import './style.css'
import {download} from './app/download.js'
import {previewSkin} from './skin/preview.js'
import {names,lookFor,defaultPresetFor,poseChoices} from './app/models.js'
import {donorsFor} from './app/studio-presets.js'
import {loadEpic,groups,poses,presets} from './epic/index.js'
import {createStage,keepFrame} from './studio/stage.js'
import {defaultRanges} from './epic/ranges.js'
const $=s=>document.querySelector(s)
const title=s=>names[s]??s[0].toUpperCase()+s.slice(1)
async function start(){
  const body=await loadEpic({native:true})
  $('#app').innerHTML=`
  <header><img src="./humanoit.png" alt=""><b>Humanoit</b><i></i><span>Body Studio</span><div class="grow"></div><button id="reset">Reset</button><button id="save">Save body</button></header>
  <div id="stage"><div id="view"></div>
    <div id="top"><select id="poses" aria-label="Pose">${poseChoices(poses).map(([id,name])=>'<option value="'+id+'">'+name+'</option>').join('')}</select><button id="fit">Fit view</button><label style="display:flex;align-items:center;background:white;padding:8px 12px;border-radius:9px;white-space:nowrap;gap:6px"><input type="checkbox" id="clothing">Show clothing</label></div>
    <div id="base">${donorsFor('epic').map(k=>'<button data-key="'+k+'">'+title(k)+'</button>').join('')}</div>
  </div>
  <aside><div class="title"><h2>Body Params</h2><button id="pins">Clear pins</button></div>
  <div id="options">
  <label><input id="scale-ranges" type="checkbox"> Scale ranges by height</label>
  <div><label><input id="unlock" type="checkbox"> Unlock body ranges</label><input type="number" id="multiple" min="1" max="5" step=".1" aria-label="Range multiplier"></div>
  </div><div class="fields">${Object.entries(groups).map(([group,ids],i)=>`<details ${i<3?'open':''}><summary>${group}</summary>${ids.map(id=>{
    const c=body.controls.find(c=>c.id===id)
    const lock=c.diagnostic?'disabled':''
    return `<div class="row" data-k="${id}"><div class="pair"><label for="c${id}">${c.label}</label><span class="actual"></span><input aria-label="${c.label} value" type="number" step="any" ${lock}>${c.diagnostic?'':`<button class="pin" title="Pin or release target" aria-label="Pin ${c.label}">◆</button>`}</div>${c.diagnostic?'':`<div class="track"><span></span><input id="c${id}" type="range" step="any"><span></span></div>`}</div>`
  }).join('')}</details>`).join('')}</div></aside>`
  const v=await createStage($('#view'),body)
  const params=new URLSearchParams(location.search)
  const force=params.get('preset')
  const old=JSON.parse(localStorage.getItem('forma.preview.2')||'{}')
  const prev=JSON.parse(localStorage.getItem('forma.preview.3')||'null')||old
  let current=donorsFor('epic').includes(prev.preset)?prev.preset:defaultPresetFor('epic')
  let targets=Object.fromEntries(Object.entries(current===prev.preset?prev.targets||{}:{}).filter(([k,v])=>prev!==old||presets[current][k]!==v))
  let pose=prev.pose||'study',m
  const opts={...defaultRanges,...prev.ranges}
  if(donorsFor('epic').includes(force)){
    current=force;targets={}
    params.delete('preset');history.replaceState(null,'',location.pathname+(params.size?'?'+params:''))
  }
  if(poseChoices(poses).some(([id])=>id===params.get('pose')))pose=params.get('pose')
  if(params.get('source')==='creator'){
    current='neutral';targets={};pose='a';Object.assign(opts,defaultRanges)
  }
  $('#scale-ranges').checked=opts.scaleByHeight
  $('#unlock').checked=opts.unlock
  $('#multiple').value=opts.multiplier
  $('#clothing').checked=!force&&prev.clothing===true
  $('#poses').value=pose
  const rows=[...document.querySelectorAll('.row[data-k]')]
  const skin=previewSkin(v,force?null:prev.look)
  let bounds
  function update(fit=false,live=false){
    opts.scaleByHeight=$('#scale-ranges').checked
    opts.unlock=$('#unlock').checked
    opts.multiplier=Math.max(1,Math.min(5,Number($('#multiple').value)||2.5))
    $('#multiple').disabled=!opts.unlock
    $('#multiple').value=opts.multiplier
    const look=lookFor(current,'epic')
    m=body.evaluate(targets,pose,{source:current,reference:true,continueFit:!fit})
    v.update(m,{...skin.apply(look),clothing:$("#clothing").checked},fit)
    if(!live||!bounds)bounds=body.native.ranges(opts)
    for(const row of rows){
      const i=+row.dataset.k,num=row.querySelector('[type=number]'),bar=row.querySelector('[type=range]')
      const value=targets[i]??m.creatorValues[i],fixed=targets[i]!=null
      const {min,max}=bounds[i]
      if(num!==document.activeElement||!live)num.value=value.toFixed(2)
      num.min=min;num.max=max
      row.title='Creator '+m.creatorValues[i].toFixed(2)+(i<27?' cm':'')+(i<27&&Math.abs(m.values[i]-m.creatorValues[i])>.005?' · With sculpt '+m.values[i].toFixed(2)+' cm':'')
      row.querySelector('.actual').textContent=fixed?m.creatorValues[i].toFixed(2)+' actual':''
      if(!bar)continue
      bar.min=min;bar.max=max;bar.value=value
      bar.previousElementSibling.textContent=min.toFixed(2)
      bar.nextElementSibling.textContent=max.toFixed(2)
      row.classList.toggle('fixed',fixed)
      row.querySelector('button').setAttribute('aria-pressed',fixed)
    }
    $('#pins').textContent='Clear pins · '+Object.keys(targets).length
    $('#pins').disabled=!Object.keys(targets).length
    for(const b of document.querySelectorAll('[data-key]'))b.classList.toggle('chosen',b.dataset.key===current)
    localStorage.setItem('forma.preview.3',JSON.stringify({preset:current,look:skin.values,targets,pose,ranges:opts,clothing:$("#clothing").checked}))
    skin.refresh()
  }
  function reset(k){skin.reset();current=k;$('#poses').value=pose;targets={};update(true)}
  rows.forEach(row=>{
    const k=+row.dataset.k
    row.querySelectorAll('input').forEach(el=>el.addEventListener(el.type==='range'?'input':'change',()=>{
      if(el.value!=='')targets[k]=Math.max(+el.min,Math.min(+el.max,+el.value))
      update(false,el.type==='range')
    }))
    const bar=row.querySelector('[type=range]')
    if(!bar)return
    bar.onchange=()=>update()
    bar.onkeydown=e=>{if(['ArrowLeft','ArrowDown','ArrowRight','ArrowUp'].includes(e.key)){
      e.preventDefault()
      bar.value=+bar.value+(['ArrowRight','ArrowUp'].includes(e.key)?1:-1)*(e.shiftKey?.1:.01)
      targets[k]=+bar.value;update()
    }}
    row.querySelector('button').onclick=()=>{if(targets[k]!=null)delete targets[k];else targets[k]=m.creatorValues[k];update()}
  })
  $('#pins').onclick=()=>{targets={};update(true)}
  for(const key of ['clothing','scale-ranges','unlock','multiple'])$('#'+key).onchange=()=>update()
  $('#reset').onclick=()=>reset(current)
  $('#fit').onclick=v.frame
  $('#save').onclick=()=>{
    download(localStorage.getItem('forma.preview.3'),'Humanoit-'+title(current)+'.json','application/json')
  }
  $('#poses').onchange=e=>{pose=e.target.value;update(true)}
  document.querySelectorAll('[data-key]').forEach(b=>b.onclick=()=>reset(b.dataset.key))
  update(true)
  const other=new URLSearchParams(location.search).get('compare')
  if(donorsFor('epic').includes(other)){
    const otherBody=keepFrame(body.evaluate({},pose,{reference:true,source:other}))
    update(true)
    await v.compare(otherBody,{...lookFor(other,'epic'),clothing:$('#clothing').checked},title(other))
    const close=document.createElement('button')
    close.innerText='Compare · '+title(other)+'   ×'
    close.onclick=()=>{v.compare(null);close.remove()}
    $('#top').appendChild(close)
  }
}
start().catch(e=>{console.error(e);$('#app').textContent=e.message})
