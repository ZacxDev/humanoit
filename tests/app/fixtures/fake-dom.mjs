// A minimal DOM for UI modules built with ui.js (h, div, span, button, tool,
// attr, pressed, lucide icons): elements with children, attributes, classes,
// dataset, style, hidden/disabled, events with bubbling, focus and text.
// Enough to drive src/app/mouth-picker.js under node --test; not a browser.
class ClassList{
  constructor(el){this.el=el}
  get set(){return new Set((this.el.className||'').split(/\s+/).filter(Boolean))}
  add(...c){const s=this.set;for(const x of c)s.add(x);this.el.className=[...s].join(' ')}
  remove(...c){const s=this.set;for(const x of c)s.delete(x);this.el.className=[...s].join(' ')}
  contains(c){return this.set.has(c)}
  toggle(c,on=!this.contains(c)){on?this.add(c):this.remove(c);return on}
}
export class Element{
  constructor(tag,doc){
    this.tagName=tag.toUpperCase();this.ownerDocument=doc;this.childNodes=[];this.parentElement=null
    this.attributes=new Map();this.className='';this.dataset={};this.hidden=false;this.disabled=false
    this.style={setProperty:(k,v)=>{this.style[k]=v}};this.listeners={};this.classList=new ClassList(this)
    this.offsetHeight=170
  }
  get children(){return this.childNodes.filter(n=>n instanceof Element)}
  append(...nodes){for(const n of nodes){const node=typeof n==='string'?new Text(n):n;node.parentElement?.removeChild?.(node);node.parentElement=this;this.childNodes.push(node)}}
  appendChild(n){this.append(n);return n}
  prepend(...nodes){const before=this.childNodes;this.childNodes=[];this.append(...nodes);this.childNodes.push(...before)}
  removeChild(n){this.childNodes=this.childNodes.filter(c=>c!==n);n.parentElement=null}
  remove(){this.parentElement?.removeChild(this)}
  replaceChildren(...nodes){for(const c of this.childNodes)c.parentElement=null;this.childNodes=[];this.append(...nodes)}
  setAttribute(k,v){
    v=String(v);this.attributes.set(k,v)
    if(k==='class')this.className=v
    else if(k==='id')this.id=v
  }
  getAttribute(k){return k==='class'?this.className||null:this.attributes.has(k)?this.attributes.get(k):k in this&&typeof this[k]==='string'&&k!=='tagName'?this[k]:null}
  hasAttribute(k){return this.attributes.has(k)}
  removeAttribute(k){this.attributes.delete(k);if(k==='src')delete this.src}
  get textContent(){return this.childNodes.map(n=>n.textContent).join('')}
  set textContent(t){this.replaceChildren(...(t===''||t==null?[]:[String(t)]))}
  addEventListener(type,fn){(this.listeners[type]??=[]).push(fn)}
  removeEventListener(type,fn){this.listeners[type]=(this.listeners[type]??[]).filter(f=>f!==fn)}
  dispatchEvent(event){
    event.target??=this
    let stopped=false
    event.stopPropagation=()=>{stopped=true}
    for(let el=this;el&&!stopped;el=el.parentElement){
      event.currentTarget=el
      for(const fn of el.listeners[event.type]??[])fn(event)
      if(event.type==='click'&&el['on'+event.type]&&el===this)el.onclick(event)
    }
    return true
  }
  click(){if(!this.disabled)this.dispatchEvent({type:'click'})}
  focus(){this.ownerDocument.activeElement=this}
  contains(n){for(let x=n;x;x=x.parentElement)if(x===this)return true;return false}
  // Every descendant element, depth first.
  *walk(){for(const c of this.children){yield c;yield* c.walk()}}
  // '.class', '#id' or '[data-family=x]' only.
  querySelectorAll(sel){
    const test=sel.startsWith('.')?e=>e.classList.contains(sel.slice(1)):sel.startsWith('#')?e=>e.id===sel.slice(1):
      (m=>e=>e.dataset[m[1]]===m[2])(sel.match(/^\[data-(\w+)=(\w+)\]$/))
    return [...this.walk()].filter(test)
  }
  querySelector(sel){return this.querySelectorAll(sel)[0]??null}
}
class Text{constructor(t){this.data=t;this.parentElement=null}get textContent(){return this.data}}
export function installDom(){
  const doc={activeElement:null,
    createElement:tag=>new Element(tag,doc),
    createElementNS:(_,tag)=>new Element(tag,doc)}
  doc.body=new Element('body',doc)
  globalThis.document=doc
  return doc
}
