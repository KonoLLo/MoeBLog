import { useShelf } from '@/features/reader/readerLocal'
import { positionLabel, useReadingHistory } from '@/features/reader/readingHistory'
import { useComicScan } from './comicShelfScan'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useOwnerProgress } from '@/lib/ownerProgress'
import { toast } from '@/lib/toast'
import { callSource, type Comic } from './comicWorker'
import type { ComicSourcesModel } from './useComicSources'
import type { ComicDiscoveryModel } from './useComicDiscovery'

interface ProgressItem {
  title: string
  sourceKey: string
  comicId: string
  ep: string
  epKey?: string
  at: number
}

const PROG_KEY = 'moehub_comic_progress'

export function useComicLibrary(registry: ComicSourcesModel, catalog: ComicDiscoveryModel) {
  const { sources, waitForSources } = registry
  const { sections } = catalog
  const ownerProgress=useOwnerProgress<ProgressItem>('comic')
  const shelf=useShelf('comic',ownerProgress)
  const recent = ref<ProgressItem[]>([])
  const history = useReadingHistory('comic', ownerProgress.mode, () => {
    const names = new Map(sources.value.map(s => [s.key, s.name]))
    return recent.value.map(p => ({
      source:p.sourceKey, id:p.comicId, title:p.title, chapter:p.ep, at:p.at,
      sourceName:names.get(p.sourceKey) || p.sourceKey, available:names.has(p.sourceKey),
      position:positionLabel('comic', p.epKey ? shelf.positions.value[p.epKey] : undefined),
    }))
  })
  function fillCovers(){
    void shelf.restoreCovers(async(entry,signal)=>{
      if(!sources.value.some(x=>x.key===entry.source)) await waitForSources()
      if(signal.aborted)return
      if(!sources.value.some(x=>x.key===entry.source))return
      const listed=sections.value.flatMap(row=>row.items).find(x=>x.sourceKey===entry.source&&x.id===entry.id)
      return listed?.cover || (await callSource<Comic>(entry.source,'loadComicDetails',[entry.id],undefined,signal))?.cover
    })
  }
  // 同时兼容早期只按 comicId 存储的记录。最近阅读已降序，同一作品保留第一条。
  const byWork = computed(() => {
    const records = new Map<string, ProgressItem>()
    for (const row of recent.value) {
      const key = JSON.stringify([row.sourceKey, row.comicId])
      if (!records.has(key)) records.set(key, row)
    }
    return records
  })
  const displayShelf = computed(()=>shelf.items.value.map(item=>{
    const progress=byWork.value.get(JSON.stringify([item.source, item.id]))
    return {...item,readKey:progress?.epKey,readAt:progress?.at,readTitle:progress?.ep,resume:!!progress}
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

  function saveProgress(comicId: string, data: Partial<ProgressItem>) {
    const key=JSON.stringify([data.sourceKey,comicId])
    if (ownerProgress.deferUntilChecked('recent:'+key, ()=>saveProgress(comicId,data))) return
    if (ownerProgress.active.value) {
      ownerProgress.rememberRecent(key, {...data,at:Date.now()} as ProgressItem)
      loadRecent()
      return
    }
    const all = readProgress()
    if(all[comicId]?.sourceKey===data.sourceKey)delete all[comicId]
    all[key]={...data,at:Date.now()} as ProgressItem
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
    recent.value = Object.values(readProgress())
      .sort((a, b) => b.at - a.at)
  }
  onMounted(loadRecent)

  return {
    ownerProgress, shelf, history, fillCovers, loadRecent, displayShelf, saveProgress, recent,scan:useComicScan(registry),
  }
}

export type ComicLibraryModel = ReturnType<typeof useComicLibrary>
