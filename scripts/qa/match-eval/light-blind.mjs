import {randomBytes,randomInt} from 'node:crypto'
import assert from 'node:assert/strict'

const methods=['studio','exposure','fit']
function rotate(a,n=1){return a.slice(n).concat(a.slice(0,n))}
function shuffle(a){
  const b=a.slice()
  for(let i=b.length-1;i>0;i--){
    const j=randomInt(i+1)
    ;[b[i],b[j]]=[b[j],b[i]]
  }
  return b
}
export function schedule(rows){
  assert.equal(rows.length,38)
  assert.equal(new Set(rows.map(x=>x.key)).size,38)
  const perms=[methods,methods.slice().reverse()].flatMap(a=>[a,rotate(a),rotate(a,2)])
  const seed=shuffle(methods)
  const orders=shuffle([...Array(6).fill(perms).flat(),seed,rotate(seed)])
  const originals=shuffle(rows).map((r,i)=>({...r,order:orders[i]}))
  // Positions 1–26 are a random subset. Even the earliest repeat
  // (39) has at least twelve intervening panels.
  const repeats=shuffle(originals.slice(0,26)).slice(0,6).map(r=>
    ({...r,repeat:true,order:rotate(r.order,randomInt(1,3))}))
  return [...originals,...repeats].map((r,i)=>({...r,id:String(i+1).padStart(2,'0')+'-'+randomBytes(6).toString('hex')}))
}
export const brief=`Review all panels once in filename order, independently. Do not compare different panels or discuss them. Source is top left. A is top right, B bottom left and C bottom right.

Which single render best matches the lighting of the source on the face? Consider where the light comes from, how soft or hard the shadows are, and overall brightness together. Ignore likeness, hair style, expression, background and clothing. Choose A, B, C, tie if no unique best, or unclear if evidence is insufficient. Do not break a tie by guessing. For each render separately, flag a visible unnatural colour cast or implausible lighting on the face, even if it is your preferred render. Do not flag a plausible warm or cool light just because it is coloured. For each flag use yes, no or unclear. Record a brief lighting cue.

Return a JSON object keyed by filename without .png. Each value has "best", "A", "B", "C" and "cue". For A, B and C enter an object with "cast" and "implausible". Use the literal options above.`

export function scorePanels(cards,votes){
  assert.equal(votes.length,3)
  const first=cards.filter(c=>!c.repeat),repeat=cards.filter(c=>c.repeat)
  assert.equal(first.length,38)
  assert.equal(repeat.length,6)
  const choice=(card,v)=>{
    const x=v[card.id].best
    return card.order['ABC'.indexOf(x)]??x
  }
  const harm=(card,v,method)=>{
    const {cast,implausible}=v[card.id]['ABC'[card.order.indexOf(method)]]
    return cast==='yes'||implausible==='yes'?'yes':cast==='no'&&implausible==='no'?'no':'unclear'
  }
  for(const v of votes){
    assert.equal(Object.keys(v).length,cards.length)
    for(const {id} of cards){
      const r=v[id]
      assert(['A','B','C','tie','unclear'].includes(r?.best),id)
      assert(typeof r.cue==='string'&&r.cue.trim(),id)
      for(const label of 'ABC')for(const k of ['cast','implausible'])assert(['yes','no','unclear'].includes(r[label]?.[k]),id)
    }
  }
  const agreement=votes.map(v=>repeat.filter(card=>{
    const c=choice(card,v)
    return c!=='unclear'&&c===choice(first.find(r=>r.key===card.key),v)
  }).length)
  const rows=first.map(card=>{
    const prefs=votes.map(v=>choice(card,v))
    const win=!card.identical&&prefs.filter(x=>x==='fit').length>=2
    const flags=Object.fromEntries(methods.map(m=>[m,votes.map(v=>harm(card,v,m))]))
    return {key:card.key,group:card.group,prefs,win,flags}
  })
  const count=(r,x)=>r.filter(i=>i===x).length
  const wins=rows.filter(r=>r.win).length
  const harms=Object.fromEntries(methods.map(m=>[m,rows.filter(r=>count(r.flags[m],'yes')>=2).length]))
  const unsure=rows.filter(r=>count(r.flags.fit,'unclear')>=2).length
  const consistent=Math.min(...agreement)>=4&&agreement.reduce((a,b)=>a+b,0)>=14
  const strata=Object.fromEntries(['directional','bright'].map(g=>{
    const subset=rows.filter(r=>r.group===g)
    return [g,{wins:subset.filter(r=>r.win).length,n:subset.length}]
  }))
  const status=!consistent||unsure?'INCONCLUSIVE':wins>=20&&harms.fit<=2?'PASS':'STOP'
  return {status,wins,harms,unsure,agreement,strata,ties:count(rows.flatMap(r=>r.prefs),'tie'),
    unclear:count(rows.flatMap(r=>r.prefs),'unclear'),rows}
}
