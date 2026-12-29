import type { Bookmark } from '@/lib/shelfTypes'
import { useShelf, type SavedEntry } from '@/features/reader/readerLocal'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useOwnerProgress } from '@/lib/ownerProgress'
import { toast } from '@/lib/toast'
import { shencouCover } from './source/shencouCover'
import { bookInfo as loadBookInfo } from './source'
import { bookPositionKey, useBookScan } from './bookShelfScan'
import type { BookSources } from './useBookSources'
import type { BookDiscovery } from './useBookDiscovery'
import type { BookSegment } from '@shared/book/bookSegments'

interface ProgressItem {
  sourceId?:number
  srcIndex: number
  bookUrl: string
  title: string
  chapter: string
  chapterUrl?: string
  segments?: BookSegment[]
  at: number
}

const PROG_KEY = 'moehub_book_progress'

// 书架、封面恢复与本地或站长阅读进度。保留旧数据按书籍地址回退的逻辑。
export function useBookLibrary(registry: BookSources, discovery: BookDiscovery) {
  const { sources, curSource } = registry
  const { sections } = discovery

  const progressAll = ref<Record<string, ProgressItem>>({})

  const ownerProgress=useOwnerProgress<ProgressItem>('book')
  const shelf=useShelf('book',ownerProgress)
  const saved=ref<SavedEntry[]>([])
  const sourceKey=computed(()=>String(curSource.value?.sourceId??''))
  const posKey=(url:string)=>bookPositionKey(sourceKey.value,url)

  function fillCovers(){
    void shelf.restoreCovers(async(entry,signal)=>{
      const src=sources.value.find(x=>String(x.sourceId)===entry.source)
      if(!src)return
      const listed=sections.value.find(r=>sources.value[r.srcIndex]===src)?.items.find(x=>x.url===entry.id)
      return shencouCover(entry.id) || listed?.cover || (await loadBookInfo(src,entry.id,{signal}))?.cover
    })
  }

  function shelfProgress(item: Bookmark) {
    const legacy=progressAll.value[item.id]
    return progressAll.value[bookPositionKey(item.source,item.id)] ??
      (legacy && String(legacy.sourceId??sources.value[legacy.srcIndex]?.sourceId)===item.source ? legacy : undefined)
  }

  const displayShelf=computed(()=>shelf.items.value.map(item=>{
    const progress=shelfProgress(item)
    return {...item,cover:shencouCover(item.id) || item.cover,resume:!!(progress?.chapter || progress?.chapterUrl),
      readAt:progress?.at,readTitle:progress?.chapter,
      readKey:progress?.chapterUrl ? bookPositionKey(item.source,progress.chapterUrl) : undefined}
  }))

  function readProgress(): Record<string, ProgressItem> {
    if (ownerProgress.mode.value === 'checking') return {}
    if (ownerProgress.active.value) return ownerProgress.recent.value
    try {
      const records = JSON.parse(localStorage.getItem(PROG_KEY) || '{}')
      if (!records || Array.isArray(records) || typeof records!=='object') return {}
      return Object.fromEntries(Object.entries<ProgressItem>(records).filter(([,item])=>item && Number.isFinite(item.at)))
    } catch {
      return {}
    }
  }
  function saveProgress(bookUrl: string, data: Partial<ProgressItem>, image = false) {
    const source = String(data.sourceId ?? sourceKey.value)
    const key = bookPositionKey(source, bookUrl)
    if (ownerProgress.deferUntilChecked('recent:'+key, ()=>saveProgress(bookUrl,data,image))) return
    if (ownerProgress.active.value) {
      if (data.sourceId != null) ownerProgress.rememberRecent(key, {...data,at:Date.now()} as ProgressItem)
      loadRecent()
      return
    }
    if (image && !shelf.contains(source, bookUrl)) return
    const all = readProgress()
    const old=all[bookUrl]
    const legacy=old && (old.sourceId==null?old.srcIndex===data.srcIndex:old.sourceId===data.sourceId) ? old : undefined
    if(legacy) delete all[bookUrl]
    // 访客图片章节只更新已收藏作品的阅读时间，不落盘图片地址，也不覆盖已有文字章节。
    const record = image ? all[key] ?? legacy ?? {
      sourceId:data.sourceId, srcIndex:data.srcIndex, bookUrl, title:data.title, chapter:'',
    } : data
    all[key] = { ...record, at: Date.now() } as ProgressItem
    try { localStorage.setItem(PROG_KEY, JSON.stringify(all)) } catch {
      toast('本机空间不足或浏览器禁止保存，未能记录阅读进度','err')
      return
    }
    loadRecent()
  }
  function syncProgress(event: StorageEvent) {
    if (event.key===PROG_KEY || event.key===null) loadRecent()
  }
  watch([ownerProgress.mode,ownerProgress.recent],()=>loadRecent())
  onMounted(()=>window.addEventListener('storage',syncProgress))
  onBeforeUnmount(()=>window.removeEventListener('storage',syncProgress))
  function loadRecent() {
    progressAll.value = readProgress()
  }

  return {
    ownerProgress, shelf, saved, sourceKey, posKey, progressAll, displayShelf, fillCovers,
    loadRecent, saveProgress, scan: useBookScan(registry, entry=>shelfProgress(entry)?.segments),
  }
}

export type BookLibrary = ReturnType<typeof useBookLibrary>
