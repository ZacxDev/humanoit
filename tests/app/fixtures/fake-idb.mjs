// A small in-memory IndexedDB for tests: named databases of Map-backed object
// stores; open, databases, transactions that complete once their requests (and
// the requests those queue) are done, get/getAll/getAllKeys/put/delete and
// cursors. Ranges: IDBKeyRange.bound for string keys only.
export function fakeIndexedDB(){
  const dbs=new Map() // name -> {version, stores: Map<name, Map>}
  const later=fn=>setTimeout(fn,0)
  function transaction(entry,names,mode){
    let pending=0,done=false
    const t={mode,error:null,objectStore(name){
      if(!names.includes(name))throw Error('Store not in transaction: '+name)
      const data=entry.stores.get(name)
      const req=compute=>{
        if(done)throw Error('Transaction is not active')
        const q={result:undefined,error:null}
        pending++
        later(()=>{
          if(done)return
          try{q.result=compute()}catch(e){q.error=e;t.error??=e;pending--;t.abort();return}
          q.onsuccess?.({target:q})
          pending--
          settle()
        })
        return q
      }
      const inRange=(k,range)=>!range||typeof k==='string'&&k>=range.lower&&k<=range.upper
      return {
        get:k=>req(()=>structuredClone(data.get(k))),
        getAll:range=>req(()=>[...data].filter(([k])=>inRange(k,range)).map(([,v])=>structuredClone(v))),
        getAllKeys:range=>req(()=>[...data.keys()].filter(k=>inRange(k,range))),
        count:k=>req(()=>k===undefined?data.size:+data.has(k)),
        put:(v,k)=>{if(mode!=='readwrite')throw Error('ReadOnlyError');return req(()=>{data.set(k,structuredClone(v));return k})},
        add:(v,k)=>{if(mode!=='readwrite')throw Error('ReadOnlyError');return req(()=>{if(data.has(k))throw Error('ConstraintError');data.set(k,structuredClone(v));return k})},
        delete:k=>{if(mode!=='readwrite')throw Error('ReadOnlyError');return req(()=>{data.delete(k)})},
        openCursor(){
          const keys=[...data.keys()].sort()
          let i=0,q
          const step=()=>i<keys.length?{key:keys[i],value:structuredClone(data.get(keys[i])),continue(){i++;again()}}:null
          const again=()=>{
            pending++
            later(()=>{if(done)return;q.result=step();q.onsuccess?.({target:q});pending--;settle()})
          }
          q={result:undefined}
          again()
          return q
        }
      }
    },abort(){
      if(done)return
      done=true
      t.error??=Object.assign(Error('Aborted'),{name:'AbortError'})
      later(()=>t.onabort?.())
    }}
    function settle(){
      if(pending||done)return
      later(()=>{if(!pending&&!done){done=true;t.oncomplete?.()}})
    }
    later(settle)
    return t
  }
  function connection(name){
    const entry=dbs.get(name)
    return {
      get objectStoreNames(){return [...entry.stores.keys()]},
      createObjectStore(store){entry.stores.set(store,new Map());return {}},
      transaction(names,mode='readonly'){return transaction(entry,[names].flat(),mode)},
      close(){}
    }
  }
  return {
    dbs,
    // Test access: the Map behind a store.
    store(name,store){return dbs.get(name)?.stores.get(store)},
    async databases(){return [...dbs].map(([name,{version}])=>({name,version}))},
    open(name,version){
      const q={result:null,error:null}
      later(()=>{
        const existing=dbs.get(name)
        const target=version??existing?.version??1
        if(!existing||target>existing.version){
          const old=existing?.version??0
          let aborted=false
          dbs.set(name,existing?{...existing,version:target}:{version:target,stores:new Map()})
          q.result=connection(name)
          q.transaction={abort(){aborted=true}}
          q.onupgradeneeded?.({oldVersion:old})
          if(aborted){
            if(existing)dbs.set(name,existing);else dbs.delete(name)
            q.error=Object.assign(Error('Aborted'),{name:'AbortError'})
            return q.onerror?.()
          }
        }
        q.result=connection(name)
        q.onsuccess?.()
      })
      return q
    }
  }
}
