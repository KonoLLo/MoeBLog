import { ref } from 'vue'
export type Bookmark = { source:string; id:string; title:string; sub:string }
export function useShelf(kind:'book'|'comic') {
  const key='moe.shelf.'+kind
  const items=ref<Bookmark[]>([])
  const positions=ref<Record<string,number>>({})
  try {
    items.value=JSON.parse(localStorage.getItem(key)||'[]')
    positions.value=JSON.parse(localStorage.getItem(key+'.pos')||'{}')
  } catch {}
  const contains=(source:string,id:string)=>items.value.some(x=>x.source===source&&x.id===id)
  function toggle(item:Bookmark) {
    items.value=contains(item.source,item.id)
      ? items.value.filter(x=>x.source!==item.source||x.id!==item.id)
      : [item,...items.value]
    try {localStorage.setItem(key,JSON.stringify(items.value))} catch {}
  }
  function remember(id:string,pos:number) {
    if(!id||!Number.isFinite(pos))return
    const map=positions.value
    delete map[id]
    map[id]=pos
    const keys=Object.keys(map)
    if(keys.length>500) delete map[keys[0]]
    try {localStorage.setItem(key+'.pos',JSON.stringify(map))} catch {}
  }
  function clearPositions() {
    positions.value={}
    localStorage.removeItem(key+'.pos')
  }
  return {items,contains,toggle,positions,remember,clearPositions}
}

export type SavedText = { key:string; title:string; html:string; at:number }
// 只保存读者明确选择的正文，不存凭据、源脚本和临时图片地址。
export async function offline(action:'list'|'save'|'clear'|'remove',item?:SavedText):Promise<SavedText[]> {
  const db=await new Promise<IDBDatabase>((ok,fail)=>{
    const req=indexedDB.open('moe-reader',1)
    req.onupgradeneeded=()=>req.result.createObjectStore('texts',{keyPath:'key'})
    req.onerror=()=>fail(req.error)
    req.onsuccess=()=>ok(req.result)
  })
  try {
    return await new Promise<SavedText[]>((ok,fail)=>{
      const tx=db.transaction('texts',action==='list'?'readonly':'readwrite')
      const store=tx.objectStore('texts')
      if(action==='clear')store.clear()
      if(action==='remove'&&item)store.delete(item.key)
      if(action==='save'&&item)store.put(item)
      const list=store.getAll()
      tx.oncomplete=()=>ok(list.result.sort((a,b)=>b.at-a.at))
      tx.onabort=()=>fail(tx.error)
    })
  } finally {db.close()}
}
