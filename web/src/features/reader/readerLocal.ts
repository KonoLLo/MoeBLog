import { computed, ref, onScopeDispose, watch } from 'vue'
import { useOwnerProgress, type OwnerPositions } from '@/lib/ownerProgress'
import { mediaBookmark } from '@shared/media/mediaShelf'
import type { Bookmark } from '@/lib/shelfTypes'
import { chapterId, itemKey } from './shelfUpdates'
import { toast } from '@/lib/toast'
import { confirmDialog } from '@/lib/confirm'

// 登录状态确认前不读取访客记录。云端记录只在内存中使用。
export function useReadingProgress<T extends { at: number }>(
  kind: 'book' | 'comic' | 'listen',
  update: (records: Record<string, T>) => void,
) {
  const ownerProgress = useOwnerProgress<T>(kind)
  const key = 'moehub_' + kind + '_progress'
  function readProgress(): Record<string, T> {
    if (ownerProgress.mode.value === 'checking') return {}
    if (ownerProgress.active.value) return ownerProgress.recent.value
    try {
      const records = JSON.parse(localStorage.getItem(key) || '{}')
      if (!records || Array.isArray(records) || typeof records !== 'object') return {}
      return Object.fromEntries(Object.entries<T>(records).filter(([, item]) => item && Number.isFinite(item.at)))
    } catch {
      return {}
    }
  }
  function loadRecent() {
    update(readProgress())
  }
  function writeGuestProgress(records: Record<string, T>) {
    if (ownerProgress.mode.value !== 'guest') return
    try { localStorage.setItem(key, JSON.stringify(records)) } catch {
      toast('本机空间不足或浏览器禁止保存，未能记录阅读进度','err')
      return
    }
    loadRecent()
  }
  function syncProgress(event: StorageEvent) {
    if (event.key === key || event.key === null) loadRecent()
  }
  watch([ownerProgress.mode, ownerProgress.recent], loadRecent)
  window.addEventListener('storage', syncProgress)
  onScopeDispose(() => window.removeEventListener('storage', syncProgress))
  return { ownerProgress, readProgress, writeGuestProgress, loadRecent }
}

export function useShelf(kind: 'book' | 'comic' | 'listen', owner?: OwnerPositions) {
  const key = 'moe.shelf.' + kind
  const items = ref<Bookmark[]>([])
  const localPositions = ref<Record<string, number>>({})
  const isOwner = computed(() => !!owner?.active.value)
  const positions = computed(() => owner?.active.value ? owner.positions.value : localPositions.value)
  // Only the directory scan is cached per device. It can be much larger than
  // the bookmark itself, and must not join guest backups or progress records.
  const cacheKey = key + '.owner.scans'
  type ScanCache = Record<string, Pick<Bookmark, 'snapshot' | 'issue' | 'addedAt'>>
  function scans(): ScanCache {
    try { return JSON.parse(localStorage.getItem(cacheKey) || '{}') || {} } catch { return {} }
  }
  function reload() {
    if (owner?.active.value) {
      const cached = scans()
      items.value = owner.shelf.value.map(row => {
        const saved = cached[chapterId(itemKey(row))]
        return saved && saved.addedAt === row.addedAt
          ? { ...row, snapshot: saved.snapshot, issue: saved.issue } : row
      })
      return
    }
    if (owner?.mode.value === 'checking') { items.value = []; return }
    try {
      const rows = JSON.parse(localStorage.getItem(key) || '[]')
      if (Array.isArray(rows)) items.value = rows.filter(b => b && b.source && b.id)
    } catch {}
    try {
      const saved = JSON.parse(localStorage.getItem(key+'.pos') || '{}')
      if (saved && typeof saved==='object' && !Array.isArray(saved)) localPositions.value = saved
    } catch {}
  }
  if (owner) watch([owner.mode,owner.shelf],reload,{ immediate:true, flush:'sync' })
  else reload()
  const sync = (event:StorageEvent) => {
    if(!isOwner.value && (event.key===key || event.key===key+'.pos' || event.key===null)) reload()
  }
  window.addEventListener('storage',sync)
  onScopeDispose(()=>window.removeEventListener('storage',sync))
  const contains = (source: string, id: string) => items.value.some((x) => x.source === source && x.id === id)
  function writeOwner(update:(rows:Bookmark[])=>Bookmark[]) {
    if (!owner?.active.value) return false
    const previous = new Map(items.value.map(row => [itemKey(row),row]))
    const next = update(items.value)
    const changes: { key:string; value:Bookmark|null }[] = []
    const cached: ScanCache = {}
    for (const row of next) {
      const id = itemKey(row), before = previous.get(id)
      previous.delete(id)
      if (row.snapshot || row.issue) cached[chapterId(id)] = { snapshot:row.snapshot, issue:row.issue, addedAt:row.addedAt }
      if (before === row) continue
      const value = mediaBookmark(kind,row)
      if (!value || new TextEncoder().encode(JSON.stringify([id,value])).length > 38_000) {
        toast('收藏信息无效或图片索引过多，本次更改未保存','err')
        return false
      }
      if (!before || JSON.stringify(value) !== JSON.stringify(mediaBookmark(kind,before))) changes.push({ key:id, value })
    }
    for (const id of previous.keys()) changes.push({key:id,value:null})
    if (changes.length && !owner.saveShelf(changes)) return false
    try { localStorage.setItem(cacheKey, JSON.stringify(cached)) }
    catch { toast('本机追更缓存未保存，请检查存储空间','err') }
    items.value = next
    return true
  }
  function mergeBookmarks(entries:Bookmark[]) {
    if (!owner?.active.value) return false
    const fresh = entries.filter(row => !contains(row.source,row.id))
    return writeOwner(rows => [...rows,...fresh.map(row => ({
      ...row, addedAt: row.addedAt ?? Date.now(), snapshot: undefined, issue: undefined,
    }))])
  }
  function write(update:(rows:Bookmark[])=>Bookmark[]) {
    if (owner?.mode.value === 'checking') {
      toast('正在确认登录状态，请稍后重试','info')
      return false
    }
    if (isOwner.value) return writeOwner(update)
    try {
      const rows=JSON.parse(localStorage.getItem(key)||'[]')
      if (!Array.isArray(rows)) throw Error()
      const next=update(rows)
      localStorage.setItem(key,JSON.stringify(next))
      items.value=next
      return true
    } catch {
      toast('无法保存收藏，请检查本机存储空间或备份数据','err')
      return false
    }
  }
  function edit(keys:Set<string>, change:(item:Bookmark)=>Bookmark|null) {
    return write(rows=>rows.map(row=>keys.has(itemKey(row))?change(row):row).filter((x):x is Bookmark=>!!x))
  }
  async function toggle(item: Bookmark) {
    const id=itemKey(item)
    const existing=items.value.find(row=>itemKey(row)===id)
    if (existing?.pictures?.length) {
      const ownerMode = isOwner.value
      const confirmed = await confirmDialog({ title:'从书架移除《'+existing.title+'》？',
        text:'相关图片索引会一并移除，阅读进度会保留。', okText:'移除', danger:true })
      if (!confirmed || ownerMode !== isOwner.value) return
    }
    return write(rows=> {
      const others=rows.filter(row=>itemKey(row)!==id)
      return existing ? others : [{...item,addedAt:Date.now()},...others]
    })
  }
  // Replace in place with one write. A failed write leaves the old shelf intact.
  function replace(source: string, id: string, item: Bookmark) {
    if (!contains(source,id)) return
    const next = items.value.filter(row => row.source !== item.source || row.id !== item.id)
    const index = next.findIndex(row => row.source === source && row.id === id)
    if (index < 0) return
    const {group,pinned,later,addedAt}=next[index]
    next[index] = {...item,group,pinned,later,addedAt}
    if (!write(() => next)) throw Error('无法保存收藏')
  }
  // Resolve only missing covers on first shelf visit. Never restore a removed bookmark.
  const covers = new AbortController()
  onScopeDispose(()=>covers.abort())
  const attempted = new Set<string>()
  async function restoreCovers(resolve:(entry:Bookmark, signal:AbortSignal)=>Promise<string|undefined>){
    const signedIn=isOwner.value
    const pending=items.value.filter(entry=>!entry.cover&&!entry.finished)
    async function next(){
      while(pending.length&&!covers.signal.aborted){
        const entry=pending.shift()!
        const id=itemKey(entry)
        if(attempted.has(id))continue
        attempted.add(id)
        try{
          const cover=await resolve(entry,covers.signal)
          if(!cover || covers.signal.aborted)continue
          const current=items.value.find(x=>itemKey(x)===id)
          if(!current || current.cover || current.addedAt!==entry.addedAt)continue
          if (signedIn===isOwner.value) edit(new Set([id]),row =>
            !row.cover && row.addedAt===entry.addedAt ? {...row,cover} : row)
        }catch{ /* keep the bookmark when its source is unavailable */ }
      }
    }
    await Promise.all([next(),next()])
  }
  function remember(id: string, pos: number) {
    if (!id || !Number.isFinite(pos)) return
    if (owner?.deferUntilChecked('position:'+id, ()=>remember(id,pos))) return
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
  return { reload, items, mergeBookmarks, owner, contains, toggle, edit, replace, restoreCovers, positions, remember, isOwner }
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
