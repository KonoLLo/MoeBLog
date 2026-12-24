import { computed, ref, onScopeDispose } from 'vue'
import type { OwnerPositions } from './ownerProgress'
export type Bookmark = { source: string; id: string; title: string; sub: string; cover?: string }
export function useShelf(kind: 'book' | 'comic', owner?: OwnerPositions) {
  const key = 'moe.shelf.' + kind
  const items = ref<Bookmark[]>([])
  const localPositions = ref<Record<string, number>>({})
  const positions = computed(() => owner?.active.value ? owner.positions.value : localPositions.value)
  function reload() {
    try {
      const rows = JSON.parse(localStorage.getItem(key) || '[]')
      if (Array.isArray(rows)) items.value = rows.filter(b => b && b.source && b.id)
    } catch {}
    try {
      const saved = JSON.parse(localStorage.getItem(key+'.pos') || '{}')
      if (saved && typeof saved==='object' && !Array.isArray(saved)) localPositions.value = saved
    } catch {}
  }
  reload()
  const sync = (event:StorageEvent) => {
    if(event.key===key || event.key===key+'.pos' || event.key===null) reload()
  }
  window.addEventListener('storage',sync)
  onScopeDispose(()=>window.removeEventListener('storage',sync))
  const contains = (source: string, id: string) => items.value.some((x) => x.source === source && x.id === id)
  function toggle(item: Bookmark) {
    items.value = contains(item.source, item.id)
      ? items.value.filter((x) => x.source !== item.source || x.id !== item.id)
      : [item, ...items.value]
    try {
      localStorage.setItem(key, JSON.stringify(items.value))
    } catch {}
  }
  // Resolve only missing covers on first shelf visit. Never restore a removed bookmark.
  const covers = new AbortController()
  onScopeDispose(()=>covers.abort())
  const attempted = new Set<string>()
  async function restoreCovers(resolve:(entry:Bookmark, signal:AbortSignal)=>Promise<string|undefined>){
    const pending=items.value.filter(entry=>!entry.cover)
    async function next(){
      while(pending.length&&!covers.signal.aborted){
        const entry=pending.shift()!
        const id=JSON.stringify([entry.source,entry.id])
        if(attempted.has(id))continue
        attempted.add(id)
        try{
          const cover=await resolve(entry,covers.signal)
          if(!cover || covers.signal.aborted || !items.value.includes(entry))continue
          entry.cover=cover
          const saved:Bookmark[]=JSON.parse(localStorage.getItem(key)||'[]')
          const stored=saved.find(x=>x.id===entry.id&&x.source===entry.source)
          if(stored&&!stored.cover){
            stored.cover=cover
            localStorage.setItem(key,JSON.stringify(saved))
          }
        }catch{ /* keep the bookmark when its source is unavailable */ }
      }
    }
    await Promise.all([next(),next()])
  }
  function remember(id: string, pos: number) {
    if (!id || !Number.isFinite(pos)) return
    if(owner?.active.value) { owner.rememberPosition(id,pos); return }
    const map = localPositions.value
    delete map[id]
    map[id] = pos
    const keys = Object.keys(map)
    if (keys.length > 500) delete map[keys[0]]
    try {
      localStorage.setItem(key + '.pos', JSON.stringify(map))
    } catch {}
  }
  function clearPositions() {
    localPositions.value = {}
    try { localStorage.removeItem(key + '.pos') } catch {}
  }
  return { reload, items, contains, toggle, restoreCovers, positions, remember, clearPositions }
}

export type SavedEntry = { key: string; title: string; at: number }
export type SavedText = SavedEntry & { html: string }
// 只保存读者明确选择的正文，不存凭据、源脚本和临时图片地址。
function readerDb() {
  return new Promise<IDBDatabase>((ok, fail) => {
    const req = indexedDB.open('moe-reader', 2)
    let blocked = false
    req.onblocked = () => {
      blocked = true
      fail(new Error('离线阅读库正在被其他页面使用，请关闭其他阅读页面后重试'))
    }
    req.onupgradeneeded = () => {
      const store = req.result.objectStoreNames.contains('texts')
        ? req.transaction!.objectStore('texts')
        : req.result.createObjectStore('texts', { keyPath: 'key' })
      if (!store.indexNames.contains('summary')) store.createIndex('summary', ['at', 'title'])
    }
    req.onerror = () => fail(req.error)
    req.onsuccess = () => {
      const db = req.result
      if (blocked) { db.close(); return }
      db.onversionchange = () => db.close()
      ok(db)
    }
  })
}

export async function savedChapter(key: string) {
  const db = await readerDb()
  try {
    return await new Promise<SavedText | undefined>((ok, fail) => {
      const req = db.transaction('texts').objectStore('texts').get(key)
      req.onsuccess = () => ok(req.result)
      req.onerror = () => fail(req.error)
    })
  } finally {
    db.close()
  }
}

// 首页仅读取索引，避免展开书架前就把全部章节正文读进内存。
export async function offline(
  action: 'list' | 'save' | 'clear' | 'remove',
  item?: SavedEntry,
): Promise<SavedEntry[]> {
  const db = await readerDb()
  try {
    return await new Promise<SavedEntry[]>((ok, fail) => {
      const tx = db.transaction('texts', action === 'list' ? 'readonly' : 'readwrite')
      const store = tx.objectStore('texts')
      if (action === 'clear') store.clear()
      if (action === 'remove' && item) store.delete(item.key)
      if (action === 'save' && item) store.put(item)
      const rows: SavedEntry[] = []
      const list = store.index('summary').openKeyCursor(null, 'prev')
      list.onsuccess = () => {
        const cursor = list.result
        if (!cursor) return
        const [at, title] = cursor.key as [number, string]
        rows.push({ at, title, key: String(cursor.primaryKey) })
        cursor.continue()
      }
      tx.oncomplete = () => ok(rows)
      tx.onabort = () => fail(tx.error)
    })
  } finally {
    db.close()
  }
}
