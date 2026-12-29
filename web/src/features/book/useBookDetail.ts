import { isReadableChapter, findChapter } from './chapterChoice'
import { measure } from '@/lib/mediaRuntime'
import { bookLoadFailure, bookLoadMessage } from './bookLoadStatus'
import { computed, nextTick, ref } from 'vue'
import { toast } from '@/lib/toast'
import { isAbortError, throwIfAborted } from '@/lib/abort'
import { shencouCover } from './source/shencouCover'
import { bookInfo as loadBookInfo, sourceMediaKind, tocResult as loadToc, type BookInfo, type BookMediaKind, type Chapter } from './source'
import type { Edition } from './editionSource'
import type { BookNavigation, Stage } from './useBookNavigation'
import type { BookSources } from './useBookSources'
import type { BookSearch } from './useBookSearch'
import type { BookDiscovery } from './useBookDiscovery'
import type { BookDirectory } from './useBookDirectory'
import type { BookLibrary } from './useBookLibrary'
import type { BookReaderState } from './useBookReaderState'

// 书籍详情、目录加载与返回来源。正文操作由调用方传入，避免阅读器和详情互相初始化。
export function useBookDetail(
  nav: BookNavigation,
  registry: BookSources,
  query: BookSearch,
  discovery: BookDiscovery,
  directory: BookDirectory,
  library: BookLibrary,
  session: BookReaderState,
) {
  const { stage, err, detailScope, readerScope, prefetchScope, stopPageRequests } = nav
  const { sources, srcIndex, curSource, selectSource } = registry
  const { editionKey, q, search } = query
  const { invalidateLists } = discovery
  const { chapters, tocIssue, tocPage, tocQuery, locateChapter } = directory
  const { ownerProgress, progressAll, posKey } = library
  const { imageRecent, imagePositions, imagePages, html, loadingChapter } = session

  const book = ref<{ url: string; name: string; mediaKind?: BookMediaKind } | null>(null)
  const info = ref<BookInfo | null>(null)
  const infoLoading = ref(false)
  const infoIssue=ref('')
  const trailIssue = ref('')

  const coverBroken = ref(false)
  const bookCover = computed(() => shencouCover(book.value?.url || '') || info.value?.cover)

  /** 详情是从分区页/结果页进来的，返回时回原列表 */
  const fromStage = ref<Stage>('home')

  /** 打开详情前记住来源列表，返回时别把人丢回首页 */

  let detailSeq = 0
  let beforeBook = { top: 0, source: -1 }
  const introOpen = ref(false)

  const kindTags = computed(() =>
    [
      ...new Set(
        (info.value?.kind || '')
          .split(/[,，/|、·\s]+/)
          .map((t) => t.trim())
          .filter(Boolean),
      ),
    ].slice(0, 6),
  )

  function retryToc() {
    if (book.value) void openBook(srcIndex.value, book.value.url, book.value.name, true)
  }

  async function openBook(idx: number, bookUrl: string, title: string, fresh = false, mediaKind?: BookMediaKind) {
    if(mediaKind==='audio'||(sources.value[idx]&&sourceMediaKind(sources.value[idx])==='audio')){toast('不支持听书源','info');return}
    if(book.value?.url!==bookUrl||srcIndex.value!==idx){imageRecent.value=null;imagePositions.clear()}
    imagePages.value=[]
    tocPage.value = 1
    tocQuery.value = ''
    const seq = ++detailSeq
    const signal = detailScope.next()
    readerScope.abort()
    prefetchScope.abort()
    if (!fresh && stage.value !== 'detail') {
      beforeBook = { top: window.scrollY, source: srcIndex.value }
      fromStage.value = stage.value === 'section' || stage.value === 'results' || stage.value === 'browse' ? stage.value : 'home'
    }
    introOpen.value = false
    stage.value = 'detail'
    window.scrollTo({top:0, behavior:'instant'})
    book.value = { url: bookUrl, name: title, ...(mediaKind ? {mediaKind} : {}) }
    info.value = null
    infoIssue.value=''
    tocIssue.value=''
    coverBroken.value = false
    chapters.value = []
    directory.trail.reset()
    trailIssue.value = ''
    err.value = ''
    /** 换源会触发 watch(srcIndex) 重算分类；这次是程序改的，不该清掉结果页 */
    selectSource(idx)
    const src = sources.value[idx]
    if (!src) return

    const hasInfo = !!src.ruleBookInfo
    infoLoading.value = hasInfo
    const infoTask = hasInfo
      ? measure('小说',src.sourceId??0,'详情',()=>loadBookInfo(src, bookUrl, { signal, fresh }),bi=>!!(bi.name||bi.author||bi.intro||bi.tocUrl)).catch((e) => {
          if (isAbortError(e) || signal.aborted) throw e
          if(seq===detailSeq)infoIssue.value=bookLoadMessage('详情',[bookLoadFailure(e)||'failed'])
          return null
        })
      : Promise.resolve(null)
    // 详情规则里带 tocUrl 时目录地址依赖详情结果；否则目录与详情并行拉，同 URL 请求会复用
    const readDirectory=(url?:string)=>measure('小说',src.sourceId??0,'目录',()=>loadToc(src,bookUrl,url,{signal,fresh}),result=>result.chapters.some(isReadableChapter),result=>!!result.warning)
    const tocTask = hasInfo && src.ruleBookInfo?.tocUrl
      ? infoTask.then((bi) => {
          throwIfAborted(signal)
          return readDirectory(bi?.tocUrl || undefined)
        })
      : readDirectory()

    try {
      const [bi] = await Promise.all([infoTask, tocTask.then(async (result) => {
        if (seq !== detailSeq || signal.aborted) return
        const list=result.chapters
        tocIssue.value=result.warning||''
        let rows = list.filter(ch=>ch.mediaKind!=='audio')
        if (rows.length) {
          await ownerProgress.ready
          if (seq !== detailSeq || signal.aborted) return
          try {
            const progress = ownerProgress.active.value ? ownerProgress.recent.value : progressAll.value
            rows = await directory.trail.restore(src,bookUrl,rows,sources.value,signal,progress[posKey(bookUrl)]?.segments,!!result.warning)
          } catch {
            if (signal.aborted || seq !== detailSeq) return
            trailIssue.value = '无法恢复分段书源，当前仅显示此源的目录。'
          }
          if (seq !== detailSeq || signal.aborted) return
        }
        chapters.value = rows
        locateChapter(recentChapter.value?.url)
        if (!list.length) err.value = '书源未返回可用章节，请重试或切换书源。'
      })])
      if (seq !== detailSeq || signal.aborted) return
      if (bi) {
        if(bi.mediaKind==='audio'){chapters.value=[];err.value='不支持听书源';return}
        info.value = bi
        if (bi.name && book.value) book.value = { ...book.value, name: bi.name }
      }
    } catch (e) {
      if (isAbortError(e) || signal.aborted || seq !== detailSeq) return
      err.value = e instanceof Error ? e.message : '目录加载失败'
    } finally {
      if (seq === detailSeq && !signal.aborted) infoLoading.value = false
    }
  }

  // The type of the actual item/episode takes precedence over the source's default.
  // A mixed-source audiobook must never fall through to the HTML text reader.
  function chapterKind(chapter?: Chapter): BookMediaKind {
    return chapter?.mediaKind || info.value?.mediaKind || book.value?.mediaKind ||
      (curSource.value ? sourceMediaKind(curSource.value) : 'text')
  }
  const isImageBook=computed(()=>chapterKind()==='image'||(chapterKind()!=='audio'&&chapters.value.some(ch=>isReadableChapter(ch)&&chapterKind(ch)==='image')))
  function imageAllowed(chapter:Chapter){
    return chapterKind(chapter)==='image'&&!chapter.isVip&&!chapter.isPay&&!chapter.isVolume&&!!chapter.url
  }

  /** 目录页的「继续阅读」：优先匹配章节地址，旧记录仅在标题唯一时恢复 */
  const recentChapter = computed(() => {
    const b = book.value
    if (!b) return null
    if (isImageBook.value && !ownerProgress.active.value) {
      if (imageRecent.value) return imageRecent.value
      const saved = library.guestImages.value.get(posKey(b.url))
      const found = saved && findChapter(chapters.value, saved.chapter, saved.chapterUrl)
      return found && imageAllowed(found) ? found : null
    }
    const legacy=progressAll.value[b.url]
    const rec = progressAll.value[posKey(b.url)] ?? (legacy && (legacy.sourceId==null?legacy.srcIndex===srcIndex.value:legacy.sourceId===curSource.value?.sourceId) ? legacy : null)
    if (!rec) return null
    const found=findChapter(chapters.value, rec.chapter, rec.chapterUrl)
    return isImageBook.value ? (found && imageAllowed(found) ? found : null) : found
  })

  const otherBooks=computed(()=>{
    const matches = query.namedResults(book.value?.name ?? '')
    const b = matches.find(x=>x.url===book.value?.url && x.srcIndex===srcIndex.value)
    return b ? matches.filter(x=>x.srcIndex!==b.srcIndex && editionKey(b)===editionKey(x)) : []
  })
  function installEdition(edition: Edition, list: Chapter[]) {
    ++detailSeq
    detailScope.abort()
    selectSource(edition.item.srcIndex)
    book.value = { url:edition.item.url, name:edition.info?.name || edition.item.name, mediaKind:edition.item.mediaKind }
    info.value = edition.info
    infoLoading.value = coverBroken.value = introOpen.value = false
    infoIssue.value = tocIssue.value = trailIssue.value = ''
    tocQuery.value = ''
    tocPage.value = 1
    imageRecent.value = null
    imagePositions.clear()
    chapters.value = list
  }

  function findOtherEdition() {
    const title = book.value?.name
    if (!title) return
    backHome()
    q.value = title
    void search(1, srcIndex.value)
  }

  function backHome() {
    detailSeq += 1
    directory.trail.reset()
    invalidateLists()
    stopPageRequests()
    infoLoading.value = false
    loadingChapter.value = false
    stage.value = 'home'
    book.value = null
    info.value = null
    chapters.value = []
    html.value = ''
    imagePages.value=[];imageRecent.value=null;imagePositions.clear()
    err.value = ''
  }

  /** 详情页返回：回搜索/分类结果或分区页，保留原来的列表状态 */
  function backFromBook(readingSeqReset: () => void) {
    detailSeq += 1
    directory.trail.reset()
    detailScope.abort()
    readerScope.abort()
    prefetchScope.abort()
    readingSeqReset()
    infoLoading.value = false
    const target = fromStage.value
    const { source, top } = beforeBook
    selectSource(source)
    stage.value = target
    fromStage.value = 'home'
    void nextTick(() => {
      if (stage.value === target) window.scrollTo({top, behavior:'instant'})
    })
    book.value = null
    info.value = null
    chapters.value = []
    html.value = ''
    imagePages.value=[];imageRecent.value=null;imagePositions.clear()
    err.value = ''
  }

  return {
    book, info, infoLoading, infoIssue, coverBroken, bookCover, fromStage, introOpen, kindTags,
    retryToc, openBook, chapterKind, imageAllowed, isImageBook, recentChapter, otherBooks,
    installEdition, trailIssue, findOtherEdition, backHome, backFromBook,
  }
}

export type BookDetail = ReturnType<typeof useBookDetail>
