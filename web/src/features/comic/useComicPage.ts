import { toast } from '@/lib/toast'
import { episodeKey } from './navigation'
import type { Picture } from '@/lib/shelfTypes'
import type { HistoryRow } from '@/features/reader/readingHistory'
import { useComicNavigation } from './navigation'
import { useComicSources } from './useComicSources'
import { useComicSearch } from './useComicSearch'
import { useComicDiscovery } from './useComicDiscovery'
import { useComicLibrary } from './useComicLibrary'
import { useComicDetail } from './useComicDetail'
import { useComicImages } from './useComicImages'
import { useComicReader } from './useComicReader'
import { useComicSwitch } from './useComicSwitch'

// 切换界面时只卸载对应视图。列表、详情历史和阅读位置随本次路由实例保留。
export function useComicPage() {
  const nav = useComicNavigation()
  const registry = useComicSources(nav)
  const query = useComicSearch(nav, registry)
  const catalog = useComicDiscovery(nav, registry, query)
  const library = useComicLibrary(registry, catalog)
  const media = useComicImages()
  const book = useComicDetail(nav, registry, library, media)
  const reader = useComicReader(nav, book, library, media)
  const switching = useComicSwitch({ nav, registry, query, library, book, reader, media })

  async function openSaved(index: number, resume = false, picture?:Picture) {
    const item = library.shelf.items.value[index]
    if (item) await openEntry(item, resume, picture)
  }

  let entrySeq = 0
  async function openEntry(item: Pick<HistoryRow, 'source'|'id'>, resume: boolean, picture?: Picture) {
    const seq = ++entrySeq
    const mode = library.ownerProgress.mode.value
    const history = library.history.active.value
    const available = () => registry.sources.value.some(source => source.key === item.source)
    if (!available()) await registry.waitForSources()
    const signal = registry.bootScope.signal
    if (!signal || signal.aborted || seq !== entrySeq || mode !== library.ownerProgress.mode.value ||
        history !== library.history.active.value) return
    if (!available()) return toast('书源不可用', 'err')
    await book.openComic(item.source, item.id)
    if (seq !== entrySeq || mode !== library.ownerProgress.mode.value) return
    const current = book.curComic.value
    if (picture && nav.stage.value==='detail' && current?.comicId===item.id && current.sourceKey===item.source) {
      const ep=book.episodes.value.find(ep=>episodeKey(current,ep)===picture.chapter)
      if (!ep) return toast('原章节已失效或目录加载失败','err')
      return reader.openReader(ep,false,false,undefined,picture.page)
    }
    if (resume && nav.stage.value === 'detail' && current?.comicId === item.id && current.sourceKey === item.source) {
      if (book.recentEp.value) reader.resumeComic()
      else if (!nav.err.value) toast('未找到上次阅读的章节，请从目录选择', 'info')
    }
  }

  function backHome() {
    catalog.cancelLists()
    book.backHome()
  }

  return {
    stage: nav.stage,
    browse: { nav, registry, query, catalog, library, openComic: book.openComic, backHome, openSaved, openEntry },
    detail: { nav, registry, library, book, reader, backHome, switching },
    reader: { nav, library, book, reader, media, switching },
  }
}

export type ComicPageModel = ReturnType<typeof useComicPage>
