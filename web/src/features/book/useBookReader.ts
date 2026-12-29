import { chapterUrls, isReadableChapter, nextReadableChapter, chapterPrefetchKey, readable } from './chapterChoice'
import type { PreparedBody } from './editionSource'
import { measure } from '@/lib/mediaRuntime'
import { canLoadBookBody } from './bookLoadStatus'
import { confirmDialog } from '@/lib/confirm'
import { offline, savedChapter, type SavedEntry, type SavedText } from '@/features/reader/readerLocal'
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { bounded } from './bookPaging'
import { toast } from '@/lib/toast'
import { isAbortError } from '@/lib/abort'
import { chapterContent, chapterContentTitle, chapterImageResources, sanitize, type Chapter } from './source'
import { loadSearchLevels } from '@/lib/sourceSearch'
import type { BookNavigation } from './useBookNavigation'
import type { BookSources } from './useBookSources'
import type { BookDirectory } from './useBookDirectory'
import type { BookLibrary } from './useBookLibrary'
import type { BookReaderState } from './useBookReaderState'
import type { BookDetail } from './useBookDetail'
import type { BookPreferences } from './useBookPreferences'
import { useChapterStream, type StreamChapter } from './useChapterStream'
import { useBookLayout } from './useBookLayout'

// 正文加载、单章预取、切章与返回目录。布局和输入复用同一份页面级阅读状态。
export function useBookReader(
  nav: BookNavigation,
  registry: BookSources,
  directory: BookDirectory,
  library: BookLibrary,
  session: BookReaderState,
  detail: BookDetail,
  prefs: BookPreferences,
) {
  const { stage, err, readerScope, prefetchScope, showSet, showToc, chromeVisible } = nav
  const { curSource, srcIndex } = registry
  const { chapters, tocQuery, tocIssue, tocStart, locateChapter, shownChapters, tocDrawerList } = directory
  const { ownerProgress, shelf, saved, posKey, saveProgress } = library
  const {
    curChapter, chapterTitle, html, imagePages, imageRecent, imagePositions, loadingChapter,
    activeKey,
  } = session
  const { book, chapterKind, imageAllowed, isImageBook, recentChapter } = detail

  const temporarySource = ref('')
  const temporarySourceId = ref<number>()
  const sourceFor = (chapter: Chapter) => directory.trail.origin(chapter)?.source ?? curSource.value
  const bodySourceId = computed(()=>temporarySourceId.value ?? (curChapter.value ? sourceFor(curChapter.value)?.sourceId : undefined))
  const bodyKey = (chapter: Chapter, url: string) => JSON.stringify([String(sourceFor(chapter)?.sourceId ?? ''),url])
  const currentSourceName = computed(() => {
    const src = curChapter.value && sourceFor(curChapter.value)
    return temporarySource.value || src?.bookSourceName || src?.name || ''
  })

  const stream = useChapterStream(nav,session,prefs,(chapter,dir)=>{
    const next=nextReadableChapter(chapters.value,chapters.value.indexOf(chapter),dir<0?-1:1)
    return next && chapterKind(next)==='text' ? next : undefined
  },loadText,()=>curChapter.value && html.value ? {
    chapter:curChapter.value,html:html.value,title:chapterTitle.value,sourceId:bodySourceId.value,
    temporary:temporarySource.value,
  } : undefined, activateVisible)

  const layout = useBookLayout(nav, session, library, detail, prefs, turnAcross, prefetchNext, stream, cancelTurn)
  const { recordPosition, restorePosition, updateReading, resetPosition } = layout
  function activateVisible(row:StreamChapter) {
    curChapter.value=row.chapter
    temporarySource.value=row.temporary || ''
    temporarySourceId.value=row.temporary ? row.sourceId : undefined
    html.value=row.html
    chapterTitle.value=row.title
    activeKey.value=posKey(row.chapter.url)
    rememberChapter(row.chapter)
  }

  async function texts(action:'list'|'save'|'remove'|'clear',item?:SavedEntry|SavedText) {
    try {
      if(action==='clear' && !await confirmDialog({title:'清除本地正文',text:'删除所有已保存的章节？',okText:'清除',danger:true}))return
      if(action==='save'){
        if(curChapter.value?.isVolume||!html.value||!activeKey.value)return
        if (!curChapter.value || temporarySource.value) return toast('仅本章换源时不覆盖原书源的离线正文','info')
        item={key:bodyKey(curChapter.value,curChapter.value.url),title:book.value?.name+' · '+curChapter.value?.name,html:html.value,at:Date.now()}
        if(html.value.length>500000 || (saved.value.length>=40&&!saved.value.some(x=>x.key===item?.key)))return toast('单章过大或已达 40 章，请先清理','err')
      }
      saved.value=await offline(action,item)
      if(action==='save')toast('已保存到此浏览器','ok')
    }catch{if(action!=='list')toast('本地存储不可用','err')}
  }

  onMounted(() => { void texts('list') })

  let readSeq = 0
  const pendingStep = ref(0)
  function cancelTurn() {
    if (!pendingStep.value) return
    readerScope.abort()
    pendingStep.value=0
  }
  watch([stage,nav.switching,nav.annotating,showToc,showSet,()=>prefs.rprefs.pages],cancelTurn,{flush:'sync'})
  function turnAcross(dir:number): boolean {
    const target=dir<0 ? previousReadable.value : nextReadable.value
    if (!target) return false
    if (chapterKind(target)!=='text') return stepChapter(dir,dir<0)
    if (pendingStep.value===dir) return true
    const signal=readerScope.next()
    pendingStep.value=dir
    void loadText(target,signal).then(async body=>{
      if (signal.aborted || stage.value!=='reader') return
      pendingStep.value=0
      resetPosition()
      await showPrepared(target,{...body,images:[],sourceName:''},dir<0 ? 1 : 0,false)
    }).catch(error=>{
      if (signal.aborted) return
      layout.playback.auto.value=false
      toast(error instanceof Error ? error.message : '载入失败，可再次翻页重试','err')
    }).finally(()=>{if (!signal.aborted) pendingStep.value=0})
    return true
  }

  // A different account must not inherit the previous reader's source cuts.
  watch(ownerProgress.active, () => {
    if (!directory.trail.history()) return
    activeKey.value = ''
    readingSeqReset()
    detail.backHome()
    toast('登录状态已变化，请重新打开作品','info')
  })

  function rememberChapter(chapter: Chapter, image = false) {
    const b = book.value
    if (!b) return
    saveProgress(b.url,{sourceId:curSource.value?.sourceId,srcIndex:srcIndex.value,
      bookUrl:b.url,title:b.name,chapter:chapter.name,chapterUrl:chapter.url,segments:directory.trail.history()},image)
  }

  async function loadText(chapter:Chapter, signal:AbortSignal, fresh=false): Promise<StreamChapter> {
    const src=sourceFor(chapter)
    if (!src) throw Error('书源不可用')
    const nextChapterUrls=src.ruleContent?.nextContentUrl?directory.trail.boundary(chapter,chapters.value):[]
    const savedKey = chapterUrls(chapter).map(url=>bodyKey(chapter,url)).find(k => saved.value.some(x => x.key === k))
    const local = !fresh && savedKey ? await savedChapter(savedKey).catch(() => undefined) : undefined
    signal.throwIfAborted()
    const stored = local ? sanitize(local.html) : ''
    if (fresh || readable(stored)) prefetchScope.abort()
    if(!readable(stored)&&!canLoadBookBody(!!tocIssue.value,!!src.ruleContent?.nextContentUrl,nextChapterUrls))
      throw Error('目录未完整载入，无法确认本章分页边界，请重试目录')

    const text = readable(stored) ? stored : await measure('小说',src.sourceId??0,'正文',()=>prefetchScope.take(
      chapterPrefetchKey(bodyKey(chapter,chapter.url),nextChapterUrls), signal, active => chapterContent(src, chapter, { signal: active, fresh, nextChapterUrls }),
    ),readable)
    signal.throwIfAborted()
    if (!readable(text)) throw new Error('书源未返回有效正文，请重试或返回目录换源。')

    // Saved local text keeps its directory title; fresh/prefetched bodies
    // may display the first response's static title without altering identity.
    return {chapter,html:text,title:readable(stored)?'':chapterContentTitle(src,chapter,text,nextChapterUrls),sourceId:src.sourceId}
  }

  async function read(chapter: Chapter, resume=false, fresh=false, fromEnd=false) {
    if(!isReadableChapter(chapter))return
    cancelTurn()
    const kind = chapterKind(chapter)
    if(kind==='image'&&!imageAllowed(chapter)){toast('该章节不是可直接阅读的普通图片','err');return}
    if (kind !== 'text' && kind!=='image') { toast('此媒体类型暂未接入阅读页', 'err'); return }
    resetPosition()
    const src = sourceFor(chapter)
    const b = book.value
    if (!src || !b) return
    const seq = ++readSeq
    temporarySource.value = ''
    temporarySourceId.value = undefined
    const signal = readerScope.next()
    loadingChapter.value = true
    stage.value = 'reader'
    html.value = ''
    imagePages.value=[]
    err.value = ''
    showSet.value = false
    showToc.value = false
    chromeVisible.value = true
    curChapter.value = chapter
    chapterTitle.value=''
    try {
      await ownerProgress.ready
      if(seq!==readSeq||signal.aborted)return
      if(kind==='image'){
        prefetchScope.abort()
        if(!src.sourceId)throw Error('书源不可用')
        const current=await loadSearchLevels('read',signal)
        if(!current.has(src.sourceId))throw Error('该书源已停用')
        const pages=await chapterImageResources(src,chapter,{signal,fresh})
        if(seq!==readSeq||signal.aborted)return
        imagePages.value=pages.urls
        imageRecent.value=chapter
        const visit = library.guestImages.value.get(posKey(b.url))
        const previous = visit?.chapterUrl === chapter.url ? visit.offset : undefined
        const offset=fromEnd?1:resume?(ownerProgress.active.value ? shelf.positions.value[posKey(chapter.url)]??0 : imagePositions.get(chapter.url)??previous??0):0
        loadingChapter.value=false
        await nextTick()
        if(seq!==readSeq||signal.aborted)return
        restorePosition(offset)
        rememberChapter(chapter, true)
        recordPosition()
        return
      }
      const keys = chapterUrls(chapter).map(posKey)
      const key = keys[0]
      const positionKey = keys.find(k => shelf.positions.value[k] != null)
      const offset = fromEnd ? 1 : resume && positionKey ? bounded(shelf.positions.value[positionKey]) : 0
      const body=await loadText(chapter,signal,fresh)
      if (seq !== readSeq || signal.aborted) return
      chapterTitle.value=body.title
      html.value=body.html
      activeKey.value=key
      shelf.remember(key,offset)
      loadingChapter.value=false
      await nextTick()
      if(seq!==readSeq || signal.aborted)return
      restorePosition(offset, resume && !!positionKey ? layout.savedParagraph(positionKey) : undefined)
      rememberChapter(chapter)
      updateReading()
      stream.nearEdge(false)
    } catch (e) {
      if (signal.aborted || seq !== readSeq || stage.value !== 'reader') return
      err.value = !isAbortError(e) && e instanceof Error && e.message || '正文加载失败，请重试或换源。'
    } finally {
      if (seq === readSeq && !signal.aborted) loadingChapter.value = false
    }
  }

  // The switcher already validated the target. Paint that same response without
  // a second fetch, keeping navigation and progress on the logical directory.
  async function showPrepared(chapter: Chapter, body: PreparedBody, offset: number, once: boolean) {
    readerScope.abort()
    prefetchScope.abort()
    const seq = ++readSeq
    curChapter.value = chapter
    temporarySource.value = once ? body.sourceName : ''
    temporarySourceId.value = once ? body.sourceId : undefined
    chapterTitle.value = body.title
    html.value = body.html
    imagePages.value = body.images
    err.value = ''
    loadingChapter.value = showSet.value = showToc.value = false
    chromeVisible.value = true
    stage.value = 'reader'
    stream.start()
    if (body.images.length) {
      imageRecent.value = chapter
      imagePositions.set(chapter.url,offset)
    } else {
      activeKey.value = posKey(chapter.url)
      shelf.remember(activeKey.value,offset)
    }
    rememberChapter(chapter, !!body.images.length)
    await nextTick()
    if (seq !== readSeq || stage.value !== 'reader') return
    restorePosition(offset)
    updateReading()
  }

  /** 只预取一章，快速翻页时接手还没完成的任务。 */
  function prefetchNext(chapter: Chapter) {
    const index = chapters.value.indexOf(chapter)
    const next = nextReadableChapter(chapters.value,index,1)
    if (stream.enabled.value && (stream.loading.value===1 || stream.nextFailed.value || stream.rows.value.some(row=>row.chapter.url===next?.url))) return
    if (!next || next.url === chapter.url || chapterKind(next)!=='text' || chapterUrls(next).some(url => saved.value.some(x => x.key === bodyKey(next,url)))) return
    const src = sourceFor(next)
    if (!src) return
    const nextChapterUrls=src.ruleContent?.nextContentUrl?directory.trail.boundary(next,chapters.value):[]
    if(!canLoadBookBody(!!tocIssue.value,!!src.ruleContent?.nextContentUrl,nextChapterUrls))return
    prefetchScope.prepare(chapterPrefetchKey(bodyKey(next,next.url),nextChapterUrls), async signal => {
      const text = await chapterContent(src, next, { signal, nextChapterUrls })
      if (!readable(text)) throw new Error('预取正文为空')
      return text
    })
  }

  function readFirst(){
    const first=isImageBook.value?chapters.value.find(imageAllowed):chapters.value.find(ch=>chapterKind(ch)==='text'&&isReadableChapter(ch))
    if(first)void read(first)
    else toast('暂无可阅读的普通章节','err')
  }
  function resumeBook(){
    if(recentChapter.value)void read(recentChapter.value,true)
    else readFirst()
  }
  /** 按目录里的位置走上下章；curChapter 就是 chapters 里的那个对象，indexOf 够用 */
  const chIndex = computed(() => (curChapter.value ? chapters.value.indexOf(curChapter.value) : -1))

  const previousReadable=computed(()=>nextReadableChapter(chapters.value,chIndex.value,-1))
  const nextReadable=computed(()=>nextReadableChapter(chapters.value,chIndex.value,1))
  function stepChapter(delta: number, fromEnd = false) {
    const next=nextReadableChapter(chapters.value,chIndex.value,delta<0?-1:1)
    if (!next) return false
    void read(next,false,false,fromEnd)
    return true
  }

  function openToc() {
    showSet.value = false
    showToc.value = true
    if (tocQuery.value) tocQuery.value = ''
    locateChapter(curChapter.value?.url)
    void nextTick(() => {
      const root = tocDrawerList.value
      if (!root) return
      const el = root.querySelector<HTMLElement>('[aria-current="true"]')
      if (el) root.scrollTop = Math.max(0, el.offsetTop - root.clientHeight / 2 + el.clientHeight / 2)
    })
  }
  function pickChapter(c: Chapter) {
    if(!isReadableChapter(c))return
    showToc.value = false
    void read(c)
  }
  function openSettings() {
    showToc.value = false
    showSet.value = true
  }

  function readingSeqReset() {
    readSeq += 1
    loadingChapter.value = false
  }

  /** 阅读器返回目录：中止在途正文与预取 */
  function backToDetail() {
    // 正文加载失败不应盖住已经可用的目录。
    err.value = ''
    if (!shownChapters.value.some(c => c.url === curChapter.value?.url)) tocQuery.value = ''
    const index = locateChapter(curChapter.value?.url)
    recordPosition()
    activeKey.value=''
    readerScope.abort()
    prefetchScope.abort()
    readingSeqReset()
    stage.value = 'detail'
    imagePages.value=[]
    void nextTick(() => {
      const row = tocStart.value?.querySelectorAll('.toc-list [data-toc-row]')[index]
      if (stage.value === 'detail' && row) row.scrollIntoView({block: 'center', behavior:'instant'})
    })
  }

  return {
    layout, stream, pendingStep, cancelTurn, texts, read, readFirst, resumeBook, previousReadable, nextReadable, stepChapter,
    currentSourceName, bodySourceId, temporarySource, showPrepared, sourceFor, bodyKey,
    openToc, pickChapter, openSettings, readingSeqReset, backToDetail,
  }
}

export type BookReader = ReturnType<typeof useBookReader>
