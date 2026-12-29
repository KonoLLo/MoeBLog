import { onMounted } from 'vue'
import { toast } from '@/lib/toast'
import type { HistoryRow } from '@/features/reader/readingHistory'
import { useBookSwitch } from './useBookSwitch'
import { useBookNavigation } from './useBookNavigation'
import { useBookSources } from './useBookSources'
import { useBookCategories } from './useBookCategories'
import { useBookSearch } from './useBookSearch'
import { useBookDiscovery } from './useBookDiscovery'
import { useBookLibrary } from './useBookLibrary'
import { useBookDirectory } from './useBookDirectory'
import { useBookReaderState } from './useBookReaderState'
import { useBookPreferences } from './useBookPreferences'
import { useBookDetail } from './useBookDetail'
import { useBookReader } from './useBookReader'

// 在路由入口创建一次，子视图只负责呈现。保留换页前的筛选、请求序号和续读位置。
export function useBookPage() {
  const nav = useBookNavigation()
  const registry = useBookSources()
  const catalog = useBookCategories(nav, registry)
  const query = useBookSearch(nav, registry, catalog)
  const discovery = useBookDiscovery(nav, registry, catalog, query)
  const library = useBookLibrary(registry, discovery)
  const directory = useBookDirectory(nav)
  const session = useBookReaderState()
  const detail = useBookDetail(nav, registry, query, discovery, directory, library, session)
  const prefs = useBookPreferences(nav, () => detail.book.value ? library.posKey(detail.book.value.url) : '')
  const reader = useBookReader(nav, registry, directory, library, session, detail, prefs)
  const switcher = useBookSwitch({nav, registry, directory, detail, session, reader}, library, query)

  const { stage } = nav
  const { sources } = registry
  const { shelf, sourceKey } = library
  const { openBook, book, recentChapter, backHome, findOtherEdition } = detail
  const { resumeBook, readingSeqReset, layout } = reader

  async function openSaved(i:number,resume=false){
    const entry=shelf.items.value[i]
    if (entry) await openEntry(entry, resume)
  }
  async function openEntry(entry: Pick<HistoryRow, 'source'|'id'|'title'>, resume:boolean) {
    const idx=sources.value.findIndex(s=>String(s.sourceId)===entry.source)
    if(idx<0)return toast('书源不可用','err')
    const mode = library.ownerProgress.mode.value
    await openBook(idx,entry.id,entry.title)
    if (!resume || stage.value !== 'detail' || sourceKey.value !== entry.source ||
        book.value?.url !== entry.id || mode !== library.ownerProgress.mode.value) return
    if (recentChapter.value) resumeBook()
    else if (!nav.err.value) toast('未找到上次阅读的章节，请从目录选择', 'info')
  }

  function backFromBook() {
    detail.backFromBook(readingSeqReset)
  }

  onMounted(() => {
    prefs.loadPrefs()
    library.loadRecent()
    discovery.boot()
  })

  return {
    stage, switcher,
    browse: { nav, registry, query, catalog, discovery, library, openBook, openSaved, openEntry, backHome },
    detail: { nav, registry, library, directory, detail, reader, switcher, backFromBook, findOtherEdition },
    reader: { nav, registry, library, detail, directory, session, prefs, reader, layout, switcher, findOtherEdition },
  }
}

export type BookPage = ReturnType<typeof useBookPage>
